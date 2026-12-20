/**
 * Luat.app Chrome/Edge MV3 Options Page (bilingual VI/EN).
 *
 * Security invariants:
 * - Zero inline scripts or event handlers.
 * - Zero dynamic code execution or raw HTML injection sinks.
 * - API key is stored strictly in chrome.storage.local via DOS_LAW_SAVE_CONFIG
 *   and is NEVER logged or rendered in DOM text.
 * - Base URL is strictly restricted to pinned DOS.AI HTTPS hosts or local loopback HTTP.
 *
 * @license Apache-2.0
 */

export const STORAGE_LOCALE_KEY = "dosLawLocale";
export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";

export const BASE_URL_PRESETS = Object.freeze({
  production: "https://api.dos.ai/v1/law",
  beta: "https://beta-api.dos.ai/v1/law",
  custom: "custom",
});

const ALLOWED_HTTPS_HOSTS = new Set(["api.dos.ai", "beta-api.dos.ai"]);
const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export const I18N = Object.freeze({
  vi: Object.freeze({
    pageTitle: "Cài đặt Luat.app",
    pageSubtitle: "Cấu hình kết nối DOS.AI Law REST API v1",
    langToggleAria: "Chuyển sang tiếng Anh",
    langToggleLabel: "EN",
    apiKeyLabel: "DOS.AI API Key",
    apiKeyPlaceholder: "Dán khóa API DOS.AI của bạn",
    apiKeyHint: "Lưu trữ cục bộ trong chrome.storage.local của trình duyệt. Không bao giờ ghi log hoặc hiển thị trong DOM.",
    apiKeyConfigured: "Đã cấu hình API Key trong trình duyệt (để trống nếu muốn giữ nguyên khóa hiện tại).",
    baseUrlLabel: "API Base URL",
    presetProd: "Production — https://api.dos.ai/v1/law",
    presetBeta: "Beta — https://beta-api.dos.ai/v1/law",
    presetCustom: "Local Loopback (Offline Dev) — http://127.0.0.1",
    customBaseUrlLabel: "Địa chỉ loopback cục bộ",
    customBaseUrlPlaceholder: "http://127.0.0.1:8787/v1/law",
    customBaseUrlHint: "Chỉ cho phép https://api.dos.ai, https://beta-api.dos.ai hoặc loopback http://127.0.0.1 / http://localhost (không chứa thông tin đăng nhập).",
    saveButton: "Lưu cài đặt",
    testButton: "Kiểm tra kết nối",
    savingStatus: "Đang lưu cài đặt...",
    savedStatus: "Đã lưu cài đặt thành công.",
    testingStatus: "Đang kiểm tra kết nối tới DOS.AI Law API...",
    testSuccessStatus: "Kết nối thành công tới DOS.AI Law API.",
    testFailedStatus: "Kiểm tra kết nối thất bại",
    invalidBaseUrl: "API Base URL không hợp lệ. Chỉ chấp nhận https://api.dos.ai, https://beta-api.dos.ai hoặc http://127.0.0.1 / http://localhost.",
    missingApiKey: "Vui lòng nhập DOS.AI API Key.",
    runtimeUnavailable: "Không thể kết nối tới Service Worker của tiện ích.",
    saveFailed: "Không thể lưu cài đặt",
  }),
  en: Object.freeze({
    pageTitle: "Luat.app Settings",
    pageSubtitle: "Configure DOS.AI Law REST API v1 connection",
    langToggleAria: "Switch to Vietnamese",
    langToggleLabel: "VI",
    apiKeyLabel: "DOS.AI API Key",
    apiKeyPlaceholder: "Paste your DOS.AI API key",
    apiKeyHint: "Stored locally in browser chrome.storage.local. Never logged or printed in DOM text.",
    apiKeyConfigured: "API key is already configured in this browser (leave blank to keep existing key).",
    baseUrlLabel: "API Base URL",
    presetProd: "Production — https://api.dos.ai/v1/law",
    presetBeta: "Beta — https://beta-api.dos.ai/v1/law",
    presetCustom: "Local Loopback (Offline Dev) — http://127.0.0.1",
    customBaseUrlLabel: "Local loopback URL",
    customBaseUrlPlaceholder: "http://127.0.0.1:8787/v1/law",
    customBaseUrlHint: "Only https://api.dos.ai, https://beta-api.dos.ai, or http://127.0.0.1 / http://localhost loopback (without embedded credentials) are allowed.",
    saveButton: "Save Settings",
    testButton: "Test Connection",
    savingStatus: "Saving settings...",
    savedStatus: "Settings saved successfully.",
    testingStatus: "Testing connection to DOS.AI Law API...",
    testSuccessStatus: "Successfully connected to DOS.AI Law API.",
    testFailedStatus: "Connection test failed",
    invalidBaseUrl: "Invalid API Base URL. Only https://api.dos.ai, https://beta-api.dos.ai, or http://127.0.0.1 / http://localhost are allowed.",
    missingApiKey: "Please enter your DOS.AI API Key.",
    runtimeUnavailable: "Cannot reach the extension Service Worker.",
    saveFailed: "Failed to save settings",
  }),
});

/**
 * Redacts Bearer tokens, DOS API keys, and any extra secret literals.
 */
export function redactSecrets(text, extraSecrets = []) {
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
 * Strict SSRF guard for DOS.AI Law API Base URL:
 * - HTTPS pinned strictly to `api.dos.ai` or `beta-api.dos.ai`
 * - HTTP allowed ONLY for local loopback (`127.0.0.1`, `localhost`, `::1`)
 * - Rejects embedded credentials, query strings, and URL fragments
 */
export function isAllowedApiBaseUrl(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:") {
    return ALLOWED_HTTPS_HOSTS.has(host) && (parsed.port === "" || parsed.port === "443");
  }
  if (parsed.protocol === "http:") {
    return ALLOWED_LOOPBACK_HOSTS.has(host);
  }
  return false;
}

/**
 * Normalizes a valid Base URL by stripping trailing slashes, or returns null if invalid.
 */
export function normalizeBaseUrl(raw) {
  if (!isAllowedApiBaseUrl(raw)) {
    return null;
  }
  return new URL(raw.trim()).href.replace(/\/+$/, "");
}

/**
 * Resolves the effective Base URL from preset selector + custom input.
 */
export function resolveBaseUrlFromForm(preset, customUrl) {
  const candidate = preset === BASE_URL_PRESETS.custom ? customUrl : preset;
  return normalizeBaseUrl(candidate);
}

/**
 * Validates the options form inputs before saving or testing.
 */
export function validateOptionsForm({ apiKey = "", baseUrl = "", hasExistingKey = false }) {
  const normalizedUrl = normalizeBaseUrl(baseUrl);
  if (!normalizedUrl) {
    return { valid: false, errorKey: "invalidBaseUrl", baseUrl: null };
  }
  const trimmedKey = String(apiKey ?? "").trim();
  if (!trimmedKey && !hasExistingKey) {
    return { valid: false, errorKey: "missingApiKey", baseUrl: normalizedUrl };
  }
  return {
    valid: true,
    errorKey: null,
    baseUrl: normalizedUrl,
    apiKey: trimmedKey || undefined,
  };
}

function getDict(locale) {
  return locale === "en" ? I18N.en : I18N.vi;
}

/**
 * Browser runtime initialization — strictly guarded for Node 22 unit tests.
 */
async function initOptionsPage() {
  let currentLocale = "vi";
  let hasExistingKey = false;

  const langBtn = document.getElementById("btn-lang-toggle");
  const form = document.getElementById("options-form");
  const apiKeyInput = document.getElementById("input-api-key");
  const savedKeyBadge = document.getElementById("saved-key-badge");
  const baseUrlSelect = document.getElementById("select-base-url");
  const customUrlGroup = document.getElementById("custom-url-group");
  const customUrlInput = document.getElementById("input-custom-base-url");
  const saveBtn = document.getElementById("btn-save");
  const testBtn = document.getElementById("btn-test");
  const statusEl = document.getElementById("status-message");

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

  function setStatus(message, kind = "idle", extraSecrets = []) {
    if (!statusEl) return;
    if (!message) {
      statusEl.hidden = true;
      statusEl.textContent = "";
      statusEl.setAttribute("class", "status-message");
      return;
    }
    statusEl.hidden = false;
    statusEl.textContent = redactSecrets(message, extraSecrets);
    const cls =
      kind === "ok"
        ? "status-message is-ok"
        : kind === "error"
          ? "status-message is-error"
          : "status-message";
    statusEl.setAttribute("class", cls);
  }

  function syncCustomUrlVisibility() {
    if (!baseUrlSelect || !customUrlGroup) return;
    customUrlGroup.hidden = baseUrlSelect.value !== BASE_URL_PRESETS.custom;
  }

  function setBusy(busy) {
    if (saveBtn) saveBtn.disabled = busy;
    if (testBtn) testBtn.disabled = busy;
  }

  // Load locale & existing config
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    try {
      const stored = await chrome.storage.local.get(STORAGE_LOCALE_KEY);
      if (stored && (stored[STORAGE_LOCALE_KEY] === "vi" || stored[STORAGE_LOCALE_KEY] === "en")) {
        currentLocale = stored[STORAGE_LOCALE_KEY];
      }
    } catch {
      // Default to vi
    }
  }
  applyLocale(currentLocale);

  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      const resp = await chrome.runtime.sendMessage({ type: "DOS_LAW_GET_CONFIG" });
      const cfg = resp?.config ?? resp;
      if (cfg && typeof cfg === "object") {
        hasExistingKey = Boolean(cfg.hasApiKey || cfg.apiKeyConfigured || cfg.apiKey);
        if (savedKeyBadge) {
          savedKeyBadge.hidden = !hasExistingKey;
        }
        const savedBaseUrl = normalizeBaseUrl(cfg.baseUrl ?? "");
        if (savedBaseUrl && baseUrlSelect) {
          if (
            savedBaseUrl === BASE_URL_PRESETS.production ||
            savedBaseUrl === BASE_URL_PRESETS.beta
          ) {
            baseUrlSelect.value = savedBaseUrl;
          } else {
            baseUrlSelect.value = BASE_URL_PRESETS.custom;
            if (customUrlInput) customUrlInput.value = savedBaseUrl;
          }
        }
      }
    } catch {
      // Service worker may not be initialized yet
    }
  }
  syncCustomUrlVisibility();

  if (langBtn) {
    langBtn.addEventListener("click", async () => {
      const next = currentLocale === "vi" ? "en" : "vi";
      applyLocale(next);
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        try {
          await chrome.storage.local.set({ [STORAGE_LOCALE_KEY]: next });
        } catch {
          // Non-fatal
        }
      }
    });
  }

  if (baseUrlSelect) {
    baseUrlSelect.addEventListener("change", syncCustomUrlVisibility);
  }

  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const dict = getDict(currentLocale);
      const rawKey = apiKeyInput?.value ?? "";
      const resolvedUrl = resolveBaseUrlFromForm(
        baseUrlSelect?.value ?? DEFAULT_BASE_URL,
        customUrlInput?.value ?? ""
      );
      const check = validateOptionsForm({
        apiKey: rawKey,
        baseUrl: resolvedUrl ?? "",
        hasExistingKey,
      });
      if (!check.valid) {
        setStatus(dict[check.errorKey], "error", [rawKey]);
        return;
      }

      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
        setStatus(dict.runtimeUnavailable, "error", [rawKey]);
        return;
      }

      setBusy(true);
      setStatus(dict.savingStatus, "idle");
      try {
        const resp = await chrome.runtime.sendMessage({
          type: "DOS_LAW_SAVE_CONFIG",
          config: {
            baseUrl: check.baseUrl,
            ...(check.apiKey ? { apiKey: check.apiKey } : {}),
          },
        });
        if (resp && resp.ok) {
          hasExistingKey = true;
          if (apiKeyInput) apiKeyInput.value = "";
          if (savedKeyBadge) savedKeyBadge.hidden = false;
          setStatus(dict.savedStatus, "ok");
        } else {
          const detail = resp?.error ? `: ${resp.error}` : "";
          setStatus(`${dict.saveFailed}${detail}`, "error", [rawKey]);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatus(`${dict.saveFailed}: ${msg}`, "error", [rawKey]);
      } finally {
        setBusy(false);
      }
    });
  }

  if (testBtn) {
    testBtn.addEventListener("click", async () => {
      const dict = getDict(currentLocale);
      const rawKey = apiKeyInput?.value ?? "";
      const resolvedUrl = resolveBaseUrlFromForm(
        baseUrlSelect?.value ?? DEFAULT_BASE_URL,
        customUrlInput?.value ?? ""
      );
      const check = validateOptionsForm({
        apiKey: rawKey,
        baseUrl: resolvedUrl ?? "",
        hasExistingKey,
      });
      if (!check.valid) {
        setStatus(dict[check.errorKey], "error", [rawKey]);
        return;
      }
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
        setStatus(dict.runtimeUnavailable, "error", [rawKey]);
        return;
      }

      setBusy(true);
      setStatus(dict.testingStatus, "idle");
      try {
        const resp = await chrome.runtime.sendMessage({
          type: "DOS_LAW_TEST_CONNECTION",
          config: {
            baseUrl: check.baseUrl,
            ...(check.apiKey ? { apiKey: check.apiKey } : {}),
          },
        });
        if (resp && resp.ok) {
          setStatus(dict.testSuccessStatus, "ok");
        } else {
          const detail = resp?.error ? `: ${resp.error}` : "";
          setStatus(`${dict.testFailedStatus}${detail}`, "error", [rawKey]);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatus(`${dict.testFailedStatus}: ${msg}`, "error", [rawKey]);
      } finally {
        setBusy(false);
      }
    });
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      void initOptionsPage();
    });
  } else {
    void initOptionsPage();
  }
}
