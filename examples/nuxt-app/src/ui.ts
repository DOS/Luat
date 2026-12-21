export interface HomePageOptions {
  initialQuery?: string;
  degraded?: boolean;
  degradedWarning?: string;
  isVbhn?: boolean;
  sampleUri?: string;
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "`": "&#96;",
};

/**
 * Escapes untrusted text for safe insertion into HTML text nodes and double-quoted attributes.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"'`]/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Renders the VBHN (Văn bản hợp nhất) editorial reference badge when applicable.
 */
export function renderVbhnBadge(isVbhn: boolean): string {
  if (!isVbhn) {
    return "";
  }
  return `<span class="badge badge-vbhn" data-vbhn-badge="true">VBHN Editorial Reference — Consolidated text for reference only; verify operative legal acts.</span>`;
}

/**
 * Renders the degraded catalog warning banner when upstream catalog search is degraded.
 */
export function renderDegradedBanner(
  degraded: boolean,
  warning?: string
): string {
  if (!degraded) {
    return "";
  }
  const message =
    warning?.trim() ||
    "Catalog search is operating in degraded mode (uncached). Results may be incomplete.";
  return `<div class="banner banner-degraded" role="alert" data-degraded-banner="true"><strong>Degraded Mode:</strong> ${escapeHtml(message)}</div>`;
}

/**
 * Renders the minimal XSS-safe server-rendered interactive HTML UI (`GET /`).
 */
export function renderHomePage(options?: HomePageOptions): string {
  const safeQuery = escapeHtml(options?.initialQuery ?? "");
  const safeUri = escapeHtml(options?.sampleUri ?? "vn/nd/2020/123-nd-cp/art-10");
  const degradedHtml = renderDegradedBanner(
    Boolean(options?.degraded),
    options?.degradedWarning
  );
  const vbhnHtml = renderVbhnBadge(Boolean(options?.isVbhn));

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>DOS Legal API — Nuxt 3/4 Nitro Starter</title>
  <style>
    :root { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #f8fafc; }
    body { max-width: 960px; margin: 0 auto; padding: 1.5rem; line-height: 1.5; }
    header { border-bottom: 1px solid #cbd5e1; padding-bottom: 1rem; margin-bottom: 1.5rem; }
    h1 { margin: 0 0 0.25rem; font-size: 1.5rem; }
    .subtitle { color: #475569; margin: 0; font-size: 0.95rem; }
    .banner-degraded { background: #fef3c7; border: 1px solid #f59e0b; color: #92400e; padding: 0.75rem 1rem; border-radius: 6px; margin: 1rem 0; }
    .badge-vbhn { display: inline-block; background: #e0f2fe; border: 1px solid #0284c7; color: #0369a1; font-size: 0.8rem; font-weight: 600; padding: 0.2rem 0.55rem; border-radius: 4px; margin: 0.35rem 0; }
    section { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 1rem 1.25rem; margin-bottom: 1rem; }
    h2 { margin: 0 0 0.75rem; font-size: 1.1rem; }
    form { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    input, select, button { font: inherit; padding: 0.45rem 0.65rem; border-radius: 6px; border: 1px solid #cbd5e1; }
    input { flex: 1 1 220px; }
    button { background: #0f172a; color: #ffffff; border-color: #0f172a; cursor: pointer; }
    pre { background: #0f172a; color: #e2e8f0; padding: 0.85rem; border-radius: 6px; overflow-x: auto; font-size: 0.85rem; margin-top: 0.75rem; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <header>
    <h1>DOS Legal API — Nuxt 3/4 Nitro Starter</h1>
    <p class="subtitle">Server-side <code>@dos.ai/law</code> proxy (<code>DOS_API_KEY</code> never leaves the server).</p>
    ${vbhnHtml}
  </header>

  <div id="live-degraded" class="banner banner-degraded hidden" role="alert"></div>
  ${degradedHtml}

  <section>
    <h2>1. Legal Search (<code>GET /api/law/search</code>)</h2>
    <form id="search-form">
      <input name="q" type="search" placeholder="e.g. hóa đơn điện tử" value="${safeQuery}" required />
      <input name="domain" type="text" placeholder="domain (optional, e.g. tax)" />
      <input name="as_of" type="text" placeholder="YYYY-MM-DD (optional)" />
      <button type="submit">Search</button>
    </form>
    <pre id="search-output" class="hidden"></pre>
  </section>

  <section>
    <h2>2. Catalog Browse (<code>GET /api/law/catalog</code>)</h2>
    <form id="catalog-form">
      <input name="q" type="search" maxlength="160" placeholder="Catalog query (max 160 chars)" />
      <input name="domain" type="text" placeholder="domain (optional)" />
      <button type="submit">Browse</button>
    </form>
    <pre id="catalog-output" class="hidden"></pre>
  </section>

  <section>
    <h2>3. Effectiveness &amp; VBHN Check (<code>GET /api/law/effectiveness</code>)</h2>
    <form id="effectiveness-form">
      <input name="uri" type="text" value="${safeUri}" placeholder="vn/nd/2020/123-nd-cp/art-10" required />
      <input name="as_of" type="text" placeholder="YYYY-MM-DD (optional)" />
      <button type="submit">Check</button>
    </form>
    <div id="effectiveness-vbhn" class="hidden"></div>
    <pre id="effectiveness-output" class="hidden"></pre>
  </section>

  <section>
    <h2>4. Legal Templates &amp; .docx Export (<code>GET /api/law/templates</code>)</h2>
    <form id="templates-form">
      <input name="q" type="search" placeholder="e.g. hợp đồng lao động" />
      <label><input name="docx" type="checkbox" value="true" /> .docx only</label>
      <button type="submit">List Templates</button>
    </form>
    <pre id="templates-output" class="hidden"></pre>
  </section>

  <section>
    <h2>5. Business &amp; Invoice Vendor Risk (<code>POST /api/law/risk</code>)</h2>
    <form id="risk-form">
      <input name="tax_code" type="text" placeholder="MST (10, 10-3, or 12 digits)" required />
      <input name="invoice_date" type="text" placeholder="Invoice YYYY-MM-DD (optional)" />
      <button type="submit">Check Risk</button>
    </form>
    <pre id="risk-output" class="hidden"></pre>
  </section>

  <script src="/app.js" defer></script>
</body>
</html>`;
}

/**
 * Minimal client-side script served at `/app.js` using safe DOM APIs (`textContent` only).
 */
export function renderClientScript(): string {
  return `(() => {
  const showJson = (el, data) => {
    el.textContent = JSON.stringify(data, null, 2);
    el.classList.remove("hidden");
  };

  const setDegradedBanner = (warning) => {
    const banner = document.getElementById("live-degraded");
    if (!banner) return;
    if (warning) {
      banner.textContent = "Degraded Mode: " + warning;
      banner.classList.remove("hidden");
    } else {
      banner.textContent = "";
      banner.classList.add("hidden");
    }
  };

  const bindGetForm = (formId, outputId, buildUrl, onData) => {
    const form = document.getElementById(formId);
    const out = document.getElementById(outputId);
    if (!form || !out) return;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const fd = new FormData(form);
      const url = buildUrl(fd);
      const res = await fetch(url);
      const data = await res.json();
      if (onData) onData(data);
      showJson(out, data);
    });
  };

  bindGetForm("search-form", "search-output", (fd) => {
    const params = new URLSearchParams();
    for (const key of ["q", "domain", "as_of"]) {
      const val = String(fd.get(key) || "").trim();
      if (val) params.set(key, val);
    }
    return "/api/law/search?" + params.toString();
  });

  bindGetForm(
    "catalog-form",
    "catalog-output",
    (fd) => {
      const params = new URLSearchParams();
      for (const key of ["q", "domain"]) {
        const val = String(fd.get(key) || "").trim();
        if (val) params.set(key, val);
      }
      return "/api/law/catalog?" + params.toString();
    },
    (data) => {
      setDegradedBanner(data && data.degraded ? data.warning || "Catalog degraded." : "");
    }
  );

  bindGetForm(
    "effectiveness-form",
    "effectiveness-output",
    (fd) => {
      const params = new URLSearchParams();
      for (const key of ["uri", "as_of"]) {
        const val = String(fd.get(key) || "").trim();
        if (val) params.set(key, val);
      }
      return "/api/law/effectiveness?" + params.toString();
    },
    (data) => {
      const box = document.getElementById("effectiveness-vbhn");
      if (!box) return;
      if (data && data.vbhn_editorial_badge && data.vbhn_editorial_badge.is_vbhn) {
        box.textContent = data.vbhn_editorial_badge.label + " — " + data.vbhn_editorial_badge.note;
        box.className = "badge badge-vbhn";
      } else {
        box.textContent = "";
        box.className = "hidden";
      }
    }
  );

  bindGetForm("templates-form", "templates-output", (fd) => {
    const params = new URLSearchParams();
    const q = String(fd.get("q") || "").trim();
    if (q) params.set("q", q);
    if (fd.get("docx")) params.set("docx", "true");
    return "/api/law/templates?" + params.toString();
  });

  const riskForm = document.getElementById("risk-form");
  const riskOut = document.getElementById("risk-output");
  if (riskForm && riskOut) {
    riskForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const fd = new FormData(riskForm);
      const payload = {
        tax_code: String(fd.get("tax_code") || "").trim(),
      };
      const invoiceDate = String(fd.get("invoice_date") || "").trim();
      if (invoiceDate) payload.invoice_date = invoiceDate;
      const res = await fetch("/api/law/risk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      showJson(riskOut, await res.json());
    });
  }
})();
`;
}
