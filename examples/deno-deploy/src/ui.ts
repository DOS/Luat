/**
 * Minimal XSS-safe server-rendered HTML workspace (`GET /`) for the
 * Deno Deploy Edge BFF & Legal Watch starter.
 */

export interface HomeCitationCard {
  docNumber: string;
  nodeUri: string;
  title?: string;
  excerpt: string;
  effectivenessStatus?: string;
  isVbhn?: boolean;
}

export interface HomePageState {
  query?: string;
  domain?: string;
  asOf?: string;
  degraded?: boolean;
  degradedMessage?: string;
  citations?: HomeCitationCard[];
  errorMessage?: string;
}

export const HTML_CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

/**
 * Strictly escapes untrusted text for safe HTML interpolation (XSS defense).
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Renders the minimal server-side HTML workspace (`GET /`) without exposing
 * any server secrets to the browser.
 */
export function renderHomePage(state: HomePageState = {}): string {
  const safeQuery = escapeHtml(state.query ?? "");
  const safeDomain = escapeHtml(state.domain ?? "");
  const safeAsOf = escapeHtml(state.asOf ?? "");

  const degradedBanner = state.degraded
    ? `<div class="banner-degraded" role="alert"><strong>Degraded Mode:</strong> ${escapeHtml(
        state.degradedMessage ??
          "Upstream catalog or search is running in degraded mode; results may be partial and are served with Cache-Control: no-store."
      )}</div>`
    : "";

  const errorBanner = state.errorMessage
    ? `<div class="banner-error" role="alert">${escapeHtml(state.errorMessage)}</div>`
    : "";

  const citationItems =
    state.citations && state.citations.length > 0
      ? `<section class="results" aria-label="Search Results"><h2>Citations</h2><ul class="citation-list">${state.citations
          .map((item) => {
            const vbhnBadge = item.isVbhn
              ? `<span class="badge-vbhn" title="Editorial consolidated text — verify against amending acts">VBHN · Editorial Consolidated Text</span>`
              : "";
            const statusBadge = item.effectivenessStatus
              ? `<span class="badge-status">${escapeHtml(item.effectivenessStatus)}</span>`
              : "";
            const titleHtml = item.title
              ? `<div class="citation-title">${escapeHtml(item.title)}</div>`
              : "";
            return `<li class="citation-card"><div class="citation-meta"><strong>${escapeHtml(
              item.docNumber
            )}</strong> <code>${escapeHtml(
              item.nodeUri
            )}</code> ${statusBadge} ${vbhnBadge}</div>${titleHtml}<p>${escapeHtml(
              item.excerpt
            )}</p></li>`;
          })
          .join("")}</ul></section>`
      : "";

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Deno Deploy + DOS Legal AI Edge BFF Starter</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
    body { max-width: 880px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
    header { border-bottom: 1px solid #d0d7de; padding-bottom: 1rem; margin-bottom: 1.5rem; }
    h1 { margin: 0 0 0.25rem; font-size: 1.5rem; }
    .subtitle { margin: 0; color: #57606a; font-size: 0.95rem; }
    .grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
    .card { border: 1px solid #d0d7de; border-radius: 8px; padding: 1rem; }
    .card h2 { margin-top: 0; font-size: 1.05rem; }
    label { display: block; font-size: 0.85rem; font-weight: 600; margin-top: 0.5rem; }
    input { width: 100%; box-sizing: border-box; padding: 0.45rem 0.6rem; margin-top: 0.2rem; border: 1px solid #8c959f; border-radius: 6px; }
    button { margin-top: 0.75rem; padding: 0.5rem 0.9rem; border: 0; border-radius: 6px; background: #0969da; color: #fff; font-weight: 600; cursor: pointer; }
    .banner-degraded { background: #fff8c5; color: #4d2d00; border: 1px solid #d4a72c; border-radius: 6px; padding: 0.75rem 1rem; margin-bottom: 1rem; }
    .banner-error { background: #ffebe9; color: #82071e; border: 1px solid #cf222e; border-radius: 6px; padding: 0.75rem 1rem; margin-bottom: 1rem; }
    .badge-vbhn { display: inline-block; background: #fff8c5; color: #4d2d00; border: 1px solid #d4a72c; border-radius: 4px; padding: 0.1rem 0.4rem; font-size: 0.75rem; font-weight: 600; }
    .badge-status { display: inline-block; background: #ddf4ff; color: #0550ae; border-radius: 4px; padding: 0.1rem 0.4rem; font-size: 0.75rem; }
    .citation-list { list-style: none; padding: 0; display: grid; gap: 0.75rem; }
    .citation-card { border: 1px solid #d0d7de; border-radius: 8px; padding: 0.75rem 1rem; }
    .citation-meta { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
    .citation-title { font-weight: 600; margin-top: 0.25rem; }
    code { font-size: 0.85em; }
  </style>
</head>
<body>
  <header>
    <h1>Deno Deploy + DOS Legal AI Edge BFF Starter</h1>
    <p class="subtitle">Pure Web-Standard Deno 2 Edge BFF &amp; Legal Watch Webhook Gateway (API key stays strictly on the server).</p>
  </header>

  ${degradedBanner}
  ${errorBanner}
  ${citationItems}

  <main class="grid">
    <section class="card">
      <h2>1. Legal Search</h2>
      <form method="GET" action="/api/law/search">
        <label for="search-q">Query</label>
        <input id="search-q" name="q" required placeholder="hóa đơn điện tử" value="${safeQuery}" />
        <label for="search-domain">Domain (optional)</label>
        <input id="search-domain" name="domain" placeholder="tax" value="${safeDomain}" />
        <label for="search-as-of">As of date (YYYY-MM-DD)</label>
        <input id="search-as-of" name="as_of" placeholder="2026-01-01" value="${safeAsOf}" />
        <button type="submit">Search Laws</button>
      </form>
    </section>

    <section class="card">
      <h2>2. Catalog Browse</h2>
      <form method="GET" action="/api/law/catalog">
        <label for="cat-q">Keyword (max 160 chars)</label>
        <input id="cat-q" name="q" maxlength="160" placeholder="thuế GTGT" />
        <label for="cat-domain">Domain (optional)</label>
        <input id="cat-domain" name="domain" placeholder="tax" />
        <label for="cat-limit">Limit</label>
        <input id="cat-limit" name="limit" type="number" min="1" max="100" value="10" />
        <button type="submit">Browse Catalog</button>
      </form>
    </section>

    <section class="card">
      <h2>3. Effectiveness Check</h2>
      <form method="GET" action="/api/law/effectiveness">
        <label for="eff-uri">Canonical ELI/AKN URI</label>
        <input id="eff-uri" name="uri" required placeholder="vn/nd/2020/123-nd-cp" />
        <label for="eff-as-of">As of date (YYYY-MM-DD)</label>
        <input id="eff-as-of" name="as_of" placeholder="2026-01-01" />
        <button type="submit">Check Effectiveness</button>
      </form>
    </section>

    <section class="card">
      <h2>4. Legal Templates</h2>
      <form method="GET" action="/api/law/templates">
        <label for="tpl-q">Keyword</label>
        <input id="tpl-q" name="q" placeholder="hợp đồng lao động" />
        <label for="tpl-cat">Category / Domain</label>
        <input id="tpl-cat" name="category" placeholder="lao-dong" />
        <button type="submit">List Templates</button>
      </form>
    </section>
  </main>
</body>
</html>`;
}

export function createHtmlResponse(
  html: string,
  status: number = 200,
  requestId?: string
): Response {
  const headers: Record<string, string> = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": HTML_CSP_HEADER,
  };
  if (requestId) {
    headers["X-Request-Id"] = requestId;
  }
  return new Response(html, { status, headers });
}
