export const UI_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

const CONSOLIDATED_URI_RE = /^vn\/vbhn\//i;
const CONSOLIDATED_DOC_NUMBER_RE = /(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i;

/**
 * Strictly escapes untrusted text for safe interpolation into HTML text and attributes.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;");
}

/**
 * Returns true if the document URI or number identifies a consolidated text (VBHN).
 */
export function isVbhnRef(
  docUri?: string | null,
  docNumber?: string | null
): boolean {
  const uri = typeof docUri === "string" ? docUri.trim() : "";
  if (uri.length > 0 && CONSOLIDATED_URI_RE.test(uri)) {
    return true;
  }
  const num = typeof docNumber === "string" ? docNumber.trim() : "";
  return num.length > 0 && CONSOLIDATED_DOC_NUMBER_RE.test(num);
}

/**
 * Renders an editorial VBHN badge HTML fragment when the document is a Văn bản hợp nhất.
 */
export function renderVbhnBadge(
  docUri?: string | null,
  docNumber?: string | null
): string {
  if (!isVbhnRef(docUri, docNumber)) {
    return "";
  }
  const label = escapeHtml(
    "VBHN — Văn bản hợp nhất (editorial consolidation; verify original amending acts)"
  );
  return `<span class="badge badge-vbhn" data-badge="vbhn">${label}</span>`;
}

/**
 * Renders a warning banner HTML fragment when the upstream catalog is degraded.
 */
export function renderDegradedBanner(warning?: string | null): string {
  const text = typeof warning === "string" ? warning.trim() : "";
  if (text.length === 0) {
    return "";
  }
  return `<div class="banner banner-warning" role="alert" data-degraded="true"><strong>Degraded mode:</strong> ${escapeHtml(text)}</div>`;
}

export interface HomePageOptions {
  title?: string;
  initialQuery?: string;
  degradedWarning?: string | null;
  sampleDocUri?: string | null;
  sampleDocNumber?: string | null;
}

/**
 * Renders the zero-dependency interactive preview UI for `GET /`.
 */
export function renderHomePage(options: HomePageOptions = {}): string {
  const title = escapeHtml(
    options.title ?? "DOS Legal Core — Next.js App Router Starter"
  );
  const initialQuery = escapeHtml(options.initialQuery ?? "");
  const degradedBanner = renderDegradedBanner(options.degradedWarning);
  const vbhnBadge = renderVbhnBadge(
    options.sampleDocUri,
    options.sampleDocNumber
  );

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f8fafc;
      --fg: #0f172a;
      --card: #ffffff;
      --border: #e2e8f0;
      --accent: #1d4ed8;
      --warn-bg: #fef3c7;
      --warn-fg: #92400e;
      --vbhn-bg: #ede9fe;
      --vbhn-fg: #5b21b6;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0b1120;
        --fg: #f1f5f9;
        --card: #111827;
        --border: #1e293b;
        --accent: #60a5fa;
        --warn-bg: #451a03;
        --warn-fg: #fde68a;
        --vbhn-bg: #2e1065;
        --vbhn-fg: #ddd6fe;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.5;
    }
    main { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; }
    h1 { font-size: 1.5rem; margin: 0 0 8px; }
    .subtitle { margin: 0 0 20px; opacity: 0.8; font-size: 0.95rem; }
    .grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px;
    }
    .card h2 { font-size: 1.05rem; margin: 0 0 10px; }
    form { display: flex; flex-direction: column; gap: 8px; }
    input, select, button {
      font: inherit;
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--fg);
    }
    button {
      background: var(--accent);
      color: #ffffff;
      border: none;
      cursor: pointer;
      font-weight: 600;
    }
    .banner {
      padding: 10px 14px;
      border-radius: 8px;
      margin-bottom: 16px;
      font-size: 0.92rem;
    }
    .banner-warning { background: var(--warn-bg); color: var(--warn-fg); }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.78rem;
      font-weight: 600;
      margin-bottom: 12px;
    }
    .badge-vbhn { background: var(--vbhn-bg); color: var(--vbhn-fg); }
    pre {
      margin: 16px 0 0;
      padding: 14px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--card);
      overflow: auto;
      max-height: 420px;
      font-size: 0.85rem;
    }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p class="subtitle">Server-side <code>@dos.ai/law</code> proxy routes (<code>DOS_API_KEY</code> stays strictly on the server).</p>
    ${degradedBanner}
    ${vbhnBadge}
    <div id="live-banner"></div>
    <div class="grid">
      <section class="card">
        <h2>1. Law Search</h2>
        <form id="search-form">
          <input name="q" placeholder="e.g. hóa đơn điện tử" value="${initialQuery}" required />
          <input name="domain" placeholder="domain (optional, e.g. tax)" />
          <input name="as_of" placeholder="as_of (YYYY-MM-DD)" />
          <button type="submit">Search Laws</button>
        </form>
      </section>
      <section class="card">
        <h2>2. Catalog Browse</h2>
        <form id="catalog-form">
          <input name="q" maxlength="160" placeholder="query (max 160 chars)" />
          <input name="domain" placeholder="domain (optional)" />
          <button type="submit">Browse Catalog</button>
        </form>
      </section>
      <section class="card">
        <h2>3. Effectiveness &amp; VBHN Check</h2>
        <form id="effectiveness-form">
          <input name="uri" placeholder="vn/nd/2020/123-nd-cp or vn/vbhn/2023/15-vbhn-vpqh" required />
          <input name="as_of" placeholder="as_of (YYYY-MM-DD)" />
          <button type="submit">Check Effectiveness</button>
        </form>
      </section>
      <section class="card">
        <h2>4. Templates &amp; .docx</h2>
        <form id="templates-form">
          <input name="q" placeholder="e.g. hợp đồng lao động" />
          <input name="category" placeholder="category/domain (optional)" />
          <button type="submit">List Templates</button>
        </form>
      </section>
      <section class="card">
        <h2>5. Business &amp; Invoice Risk</h2>
        <form id="risk-form">
          <input name="tax_code" placeholder="MST (10 or 12 digits)" required />
          <input name="invoice_date" placeholder="invoice_date (optional YYYY-MM-DD)" />
          <button type="submit">Check Risk</button>
        </form>
      </section>
      <section class="card">
        <h2>6. HS Code &amp; FTA Tariff</h2>
        <form id="hs-form">
          <input name="q" placeholder="e.g. 847130 or laptop" />
          <input name="regime" placeholder="regime (optional, e.g. EVFTA, MFN)" />
          <button type="submit">Search HS Codes</button>
        </form>
      </section>
      <section class="card">
        <h2>7. TTHC Administrative Procedures</h2>
        <form id="procedures-form">
          <input name="q" placeholder="e.g. thành lập doanh nghiệp" />
          <input name="level" placeholder="level (ministry, province, ward)" />
          <button type="submit">Search Procedures</button>
        </form>
      </section>
    </div>
    <pre id="output">Submit a form above to call /api/law/* server routes.</pre>
  </main>
  <script src="/app.js" defer></script>
</body>
</html>`;
}

/**
 * Returns the static client script served at `GET /app.js` under strict `script-src 'self'` CSP.
 */
export function renderClientScript(): string {
  return `(() => {
  const output = document.getElementById("output");
  const liveBanner = document.getElementById("live-banner");

  function showBanner(text, type) {
    liveBanner.textContent = "";
    if (!text) return;
    const div = document.createElement("div");
    div.className = type === "vbhn" ? "badge badge-vbhn" : "banner banner-warning";
    div.setAttribute("role", "alert");
    div.textContent = text;
    liveBanner.appendChild(div);
  }

  async function runGet(url) {
    output.textContent = "Loading...";
    showBanner("", "");
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      const data = await res.json();
      if (data && data.degraded === true && data.warning) {
        showBanner("Degraded mode: " + data.warning, "warn");
      } else if (data && data.is_consolidated_vbhn === true && data.editorial_badge) {
        showBanner(data.editorial_badge, "vbhn");
      }
      output.textContent = JSON.stringify(data, null, 2);
    } catch (err) {
      output.textContent = "Request failed: " + (err && err.message ? err.message : String(err));
    }
  }

  document.getElementById("search-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const [k, v] of fd.entries()) if (String(v).trim()) params.set(k, String(v).trim());
    runGet("/api/law/search?" + params.toString());
  });

  document.getElementById("catalog-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const [k, v] of fd.entries()) if (String(v).trim()) params.set(k, String(v).trim());
    runGet("/api/law/catalog?" + params.toString());
  });

  document.getElementById("effectiveness-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const [k, v] of fd.entries()) if (String(v).trim()) params.set(k, String(v).trim());
    runGet("/api/law/effectiveness?" + params.toString());
  });

  document.getElementById("templates-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const [k, v] of fd.entries()) if (String(v).trim()) params.set(k, String(v).trim());
    runGet("/api/law/templates?" + params.toString());
  });

  document.getElementById("risk-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = { tax_code: String(fd.get("tax_code") || "").trim() };
    const invoiceDate = String(fd.get("invoice_date") || "").trim();
    if (invoiceDate) body.invoice_date = invoiceDate;
    output.textContent = "Loading...";
    showBanner("", "");
    try {
      const res = await fetch("/api/law/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      output.textContent = JSON.stringify(data, null, 2);
    } catch (err) {
      output.textContent = "Request failed: " + (err && err.message ? err.message : String(err));
    }
  });
  document.getElementById("hs-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const [k, v] of fd.entries()) if (String(v).trim()) params.set(k, String(v).trim());
    runGet("/api/law/hs-codes?" + params.toString());
  });

  document.getElementById("procedures-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const [k, v] of fd.entries()) if (String(v).trim()) params.set(k, String(v).trim());
    runGet("/api/law/procedures?" + params.toString());
  });
})();
`;
}
