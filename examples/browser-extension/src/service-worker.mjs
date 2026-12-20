/**
 * Luat.app — DOS Vietnamese Legal Assistant
 * Manifest V3 Stateless Service Worker
 *
 * Strict MV3 invariants:
 * - Zero mutable module-level state (persisted only in chrome.storage.local / chrome.storage.session)
 * - 100% async/await without Promise callback chaining
 * - Uses chrome.alarms for badge clearing (no timer polling)
 * - Auto-registers only when running inside an actual extension runtime (globalThis.chrome?.runtime?.id)
 */

export const DEFAULT_API_BASE_URL = "https://api.dos.ai";

export const STORAGE_KEYS = Object.freeze({
  CONFIG: "dosLawConfig",
  PENDING_LOOKUP: "dosLawPendingLookup",
  LAST_RESULT: "dosLawLastResult",
});

export const BADGE_CLEAR_ALARM = "dos-law-clear-badge";
export const BADGE_COLOR = "#0AA06E";
export const BADGE_TEXT = "OK";
export const BADGE_CLEAR_DELAY_MINUTES = 0.1;

export const CONTEXT_MENU_ITEMS = Object.freeze([
  Object.freeze({
    id: "dos-law-auto",
    title: "Luat.app: Tự động tra cứu / Auto Lookup",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-citation",
    title: "Luat.app: Kiểm tra trích dẫn & hiệu lực",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-precedent",
    title: "Luat.app: Tra cứu Án lệ TANDTC",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-template",
    title: "Luat.app: Tìm Biểu mẫu .gov.vn",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-risk",
    title: "Luat.app: Kiểm tra MST & Rủi ro Hóa đơn",
    contexts: Object.freeze(["selection"]),
  }),
]);

export const MESSAGE_TYPES = Object.freeze({
  GET_CONFIG: "DOS_LAW_GET_CONFIG",
  SAVE_CONFIG: "DOS_LAW_SAVE_CONFIG",
  GET_PENDING_LOOKUP: "DOS_LAW_GET_PENDING_LOOKUP",
  CLEAR_PENDING_LOOKUP: "DOS_LAW_CLEAR_PENDING_LOOKUP",
  LOOKUP: "DOS_LAW_LOOKUP",
});

const ALLOWED_HTTPS_HOSTS = Object.freeze(["api.dos.ai", "beta-api.dos.ai"]);
const ALLOWED_LOOPBACK_HOSTS = Object.freeze(["localhost", "127.0.0.1", "[::1]"]);
const VALID_MENU_IDS = Object.freeze(CONTEXT_MENU_ITEMS.map((item) => item.id));
const SENSITIVE_KEY_PATTERN = /^(x[-_])?api[-_]?key$|^authorization$|^access[-_]?token$|^secret$/i;

/**
 * Validates that an API base URL is pinned strictly to api.dos.ai, beta-api.dos.ai,
 * or a local loopback address for development/testing.
 */
export function isAllowedApiBaseUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (ALLOWED_HTTPS_HOSTS.includes(host)) {
    return parsed.protocol === "https:" && (parsed.port === "" || parsed.port === "443");
  }

  if (ALLOWED_LOOPBACK_HOSTS.includes(host)) {
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  }

  return false;
}

/**
 * Normalizes a validated API base URL (strips trailing slashes, query, and hash).
 */
export function normalizeApiBaseUrl(rawUrl) {
  if (!isAllowedApiBaseUrl(rawUrl)) {
    throw new Error(
      "Invalid API base URL. Allowed hosts: https://api.dos.ai, https://beta-api.dos.ai, or loopback.",
    );
  }
  const parsed = new URL(rawUrl.trim());
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

/**
 * Redacts API keys and auth tokens from any string before logging or returning errors.
 */
export function redactSecrets(input) {
  if (typeof input !== "string") {
    return "";
  }
  return input
    .replace(/dos_sk_[A-Za-z0-9_-]+/gi, "[REDACTED_API_KEY]")
    .replace(/(Bearer\s+)\S+/gi, "$1[REDACTED_TOKEN]")
    .replace(/(x-api-key\s*[:=]\s*)\S+/gi, "$1[REDACTED_API_KEY]");
}

/**
 * Produces a non-reversible masked preview of an API key for UI display.
 */
export function maskApiKey(apiKey) {
  if (typeof apiKey !== "string") {
    return "";
  }
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.length >= 12) {
    return `${trimmed.slice(0, 7)}****${trimmed.slice(-4)}`;
  }
  return "****";
}

/**
 * Extracts a safe, secret-redacted error message.
 */
export function sanitizeError(err) {
  const raw = err instanceof Error ? err.message : String(err ?? "Unknown error");
  return redactSecrets(raw) || "Unknown error";
}

/**
 * Recursively redacts secret patterns from data before persisting into chrome.storage.session.
 */
export function sanitizeForSession(value, depth = 0) {
  if (depth > 8) {
    return null;
  }
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    return redactSecrets(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForSession(item, depth + 1));
  }
  if (typeof value === "object") {
    const clean = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        continue;
      }
      clean[key] = sanitizeForSession(entry, depth + 1);
    }
    return clean;
  }
  return null;
}

/**
 * MV3-safe default lookup handler (avoids dynamic import(), which is disallowed
 * in ServiceWorkerGlobalScope per the HTML spec). Stage B wires static imports
 * from ./core.mjs and ./api-client.mjs once #311 lands on main.
 */
async function performDefaultLookup({
  query,
  baseUrl,
  apiKey,
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is unavailable for lookup.");
  }

  const endpoint = new URL("v1/law/search", `${baseUrl}/`);
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const response = await fetchImpl(endpoint.toString(), {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
    redirect: "error",
    signal:
      typeof AbortSignal?.timeout === "function"
        ? AbortSignal.timeout(15000)
        : undefined,
  });

  if (!response.ok) {
    throw new Error(`DOS Law API request failed with HTTP ${response.status}`);
  }
  return await response.json();
}

/**
 * Registers all Manifest V3 listeners on the provided chrome API surface.
 * Completely stateless — all persistent data flows through chromeApi.storage.
 */
export function registerServiceWorker(chromeApi, deps = {}) {
  if (!chromeApi || typeof chromeApi !== "object") {
    throw new TypeError("chromeApi object is required to register the service worker.");
  }

  const nowIso =
    typeof deps.nowIso === "function" ? deps.nowIso : () => new Date().toISOString();
  const generateRequestId =
    typeof deps.generateRequestId === "function"
      ? deps.generateRequestId
      : () =>
          typeof globalThis.crypto?.randomUUID === "function"
            ? globalThis.crypto.randomUUID()
            : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const performLookup =
    typeof deps.performLookup === "function"
      ? deps.performLookup
      : (params) => performDefaultLookup({ ...params, fetchImpl: deps.fetchImpl });

  async function readStoredConfig() {
    const stored = await chromeApi.storage.local.get(STORAGE_KEYS.CONFIG);
    const raw = stored?.[STORAGE_KEYS.CONFIG] ?? {};
    const baseUrl = isAllowedApiBaseUrl(raw.baseUrl)
      ? normalizeApiBaseUrl(raw.baseUrl)
      : DEFAULT_API_BASE_URL;
    const apiKey = typeof raw.apiKey === "string" ? raw.apiKey.trim() : "";
    return { baseUrl, apiKey };
  }

  function toPublicConfig(config) {
    return {
      baseUrl: config.baseUrl,
      hasApiKey: Boolean(config.apiKey),
      apiKeyPreview: maskApiKey(config.apiKey),
    };
  }

  async function handleInstalled() {
    try {
      if (typeof chromeApi.sidePanel?.setPanelBehavior === "function") {
        await chromeApi.sidePanel.setPanelBehavior({
          openPanelOnActionClick: true,
        });
      }

      if (typeof chromeApi.contextMenus?.removeAll === "function") {
        await chromeApi.contextMenus.removeAll();
      }

      if (typeof chromeApi.contextMenus?.create === "function") {
        for (const item of CONTEXT_MENU_ITEMS) {
          await chromeApi.contextMenus.create({
            id: item.id,
            title: item.title,
            contexts: [...item.contexts],
          });
        }
      }
    } catch (err) {
      if (typeof deps.onError === "function") {
        deps.onError(sanitizeError(err));
      }
    }
  }

  async function handleContextMenuClick(info, tab) {
    if (!info || !VALID_MENU_IDS.includes(info.menuItemId)) {
      return;
    }

    const selectionText =
      typeof info.selectionText === "string" ? info.selectionText.trim() : "";
    const pendingLookup = {
      requestId: generateRequestId(),
      menuItemId: info.menuItemId,
      selectionText,
      createdAt: nowIso(),
    };

    try {
      // Initiate sidePanel.open synchronously before any await to preserve the MV3 user gesture.
      const hasOpen =
        tab?.windowId != null && typeof chromeApi.sidePanel?.open === "function";
      const openPromise = hasOpen
        ? chromeApi.sidePanel.open({ windowId: tab.windowId })
        : null;
      const storagePromise = chromeApi.storage.session.set({
        [STORAGE_KEYS.PENDING_LOOKUP]: pendingLookup,
      });

      const results = await Promise.allSettled(
        openPromise ? [openPromise, storagePromise] : [storagePromise],
      );
      const openResult = openPromise ? results[0] : null;
      const storageResult = openPromise ? results[1] : results[0];

      if (openResult?.status === "rejected" && typeof deps.onError === "function") {
        deps.onError(sanitizeError(openResult.reason));
      }

      if (storageResult.status === "rejected") {
        if (typeof deps.onError === "function") {
          deps.onError(sanitizeError(storageResult.reason));
        }
        return;
      }

      if (typeof chromeApi.action?.setBadgeBackgroundColor === "function") {
        await chromeApi.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
      }
      if (typeof chromeApi.action?.setBadgeText === "function") {
        await chromeApi.action.setBadgeText({ text: BADGE_TEXT });
      }
      if (typeof chromeApi.alarms?.create === "function") {
        await chromeApi.alarms.create(BADGE_CLEAR_ALARM, {
          delayInMinutes: BADGE_CLEAR_DELAY_MINUTES,
        });
      }
    } catch (err) {
      if (typeof deps.onError === "function") {
        deps.onError(sanitizeError(err));
      }
    }
  }

  async function handleAlarm(alarm) {
    if (alarm?.name !== BADGE_CLEAR_ALARM) {
      return;
    }
    try {
      if (typeof chromeApi.action?.setBadgeText === "function") {
        await chromeApi.action.setBadgeText({ text: "" });
      }
    } catch (err) {
      if (typeof deps.onError === "function") {
        deps.onError(sanitizeError(err));
      }
    }
  }

  function isAuthorizedSender(sender) {
    if (!chromeApi.runtime?.id) {
      return false;
    }
    if (sender?.id !== chromeApi.runtime.id) {
      return false;
    }
    const extensionOrigin =
      typeof chromeApi.runtime.getURL === "function"
        ? chromeApi.runtime.getURL("")
        : `chrome-extension://${chromeApi.runtime.id}/`;
    if (typeof sender.url === "string") {
      return sender.url.startsWith(extensionOrigin);
    }
    // Reject tab/content-script senders without a verified extension URL
    return sender.tab == null;
  }

  async function processMessage(message, sender) {
    if (!isAuthorizedSender(sender)) {
      return { ok: false, error: "Unauthorized message sender." };
    }

    if (!message || typeof message !== "object" || typeof message.type !== "string") {
      return { ok: false, error: "Invalid message payload." };
    }

    switch (message.type) {
      case MESSAGE_TYPES.GET_CONFIG: {
        const config = await readStoredConfig();
        return { ok: true, config: toPublicConfig(config) };
      }

      case MESSAGE_TYPES.SAVE_CONFIG: {
        const current = await readStoredConfig();
        const nextBaseUrl =
          message.baseUrl !== undefined
            ? normalizeApiBaseUrl(message.baseUrl)
            : current.baseUrl;
        if (message.apiKey !== undefined && typeof message.apiKey !== "string") {
          return { ok: false, error: "apiKey must be a string." };
        }
        const nextApiKey =
          message.apiKey !== undefined ? message.apiKey.trim() : current.apiKey;

        const nextConfig = { baseUrl: nextBaseUrl, apiKey: nextApiKey };
        await chromeApi.storage.local.set({
          [STORAGE_KEYS.CONFIG]: nextConfig,
        });
        return { ok: true, config: toPublicConfig(nextConfig) };
      }

      case MESSAGE_TYPES.GET_PENDING_LOOKUP: {
        const stored = await chromeApi.storage.session.get(
          STORAGE_KEYS.PENDING_LOOKUP,
        );
        return {
          ok: true,
          pendingLookup: stored?.[STORAGE_KEYS.PENDING_LOOKUP] ?? null,
        };
      }

      case MESSAGE_TYPES.CLEAR_PENDING_LOOKUP: {
        await chromeApi.storage.session.remove(STORAGE_KEYS.PENDING_LOOKUP);
        return { ok: true };
      }

      case MESSAGE_TYPES.LOOKUP: {
        const query =
          typeof message.query === "string"
            ? message.query.trim()
            : typeof message.selectionText === "string"
              ? message.selectionText.trim()
              : "";
        if (!query) {
          return { ok: false, error: "Lookup query must be a non-empty string." };
        }

        const storedConfig = await readStoredConfig();
        const baseUrl = storedConfig.baseUrl;
        const rawMode =
          typeof message.mode === "string"
            ? message.mode
            : typeof message.menuItemId === "string"
              ? message.menuItemId
              : "dos-law-auto";
        const mode = VALID_MENU_IDS.includes(rawMode) ? rawMode : "dos-law-auto";
        const requestId =
          typeof message.requestId === "string" && message.requestId.trim()
            ? message.requestId.trim()
            : generateRequestId();

        const rawResult = await performLookup({
          query,
          mode,
          baseUrl,
          apiKey: storedConfig.apiKey,
          requestId,
        });
        const sanitizedResult = sanitizeForSession(rawResult);

        try {
          await chromeApi.storage.session.set({
            [STORAGE_KEYS.LAST_RESULT]: {
              requestId,
              mode,
              query: redactSecrets(query),
              result: sanitizedResult,
              updatedAt: nowIso(),
            },
          });
        } catch (storageErr) {
          if (typeof deps.onError === "function") {
            deps.onError(sanitizeError(storageErr));
          }
        }

        return { ok: true, requestId, data: sanitizedResult };
      }

      default:
        return { ok: false, error: "Unsupported message type." };
    }
  }

  function handleMessage(message, sender, sendResponse) {
    (async () => {
      try {
        const response = await processMessage(message, sender);
        sendResponse(response);
      } catch (err) {
        sendResponse({
          ok: false,
          error: sanitizeError(err),
        });
      }
    })();
    return true;
  }

  chromeApi.runtime.onInstalled.addListener(handleInstalled);
  chromeApi.contextMenus.onClicked.addListener(handleContextMenuClick);
  chromeApi.alarms.onAlarm.addListener(handleAlarm);
  chromeApi.runtime.onMessage.addListener(handleMessage);

  return {
    handleInstalled,
    handleContextMenuClick,
    handleAlarm,
    handleMessage,
  };
}

if (globalThis.chrome?.runtime?.id) {
  registerServiceWorker(globalThis.chrome);
}
