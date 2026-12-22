import type { CliIo } from "./cli.js";
import type { ParsedCliArgs } from "./cli-query.js";
import { DEFAULT_BASE_URL, DosLawApiError, DosLawClient } from "./client.js";
import {
  DEFAULT_API_KEY_ENV,
  isAllowedEndpointUrl,
  redactSecrets,
} from "./mcp-proxy.js";
import {
  HS_CODE_LEVELS,
  HS_TARIFF_CURRENCIES,
  HS_TARIFF_REGIMES,
  type HsCodeDetail,
  type HsCodeLevel,
  type HsCodeSearchQuery,
  type HsCodeSearchResponse,
  type HsCodeSummary,
  type HsTariffCalculateRequest,
  type HsTariffCalculateResponse,
  type HsTariffCurrency,
  type HsTariffRate,
  type HsTariffRegime,
} from "./types.js";
import { isHsFtaRegime, isValidHsChapter, normalizeHsCodeInput } from "./uri.js";

const VALID_HS_REGIMES = new Set<HsTariffRegime>(HS_TARIFF_REGIMES);
const VALID_HS_LEVELS = new Set<HsCodeLevel>(HS_CODE_LEVELS);
const VALID_HS_CURRENCIES = new Set<HsTariffCurrency>(HS_TARIFF_CURRENCIES);

const HS_BOOLEAN_FLAGS: ReadonlySet<string> = new Set(["json", "mock"]);

const HS_NORMALIZE_ALLOWED_FLAGS = new Set(["normalize", "json"]);

const HS_SEARCH_ALLOWED_FLAGS = new Set([
  "query",
  "chapter",
  "level",
  "regime",
  "as-of",
  "page",
  "limit",
  "mock",
  "json",
  "base-url",
  "api-key",
  "api-key-env",
]);

const HS_DETAIL_ALLOWED_FLAGS = new Set([
  "regime",
  "as-of",
  "mock",
  "json",
  "base-url",
  "api-key",
  "api-key-env",
]);

const HS_CALC_ALLOWED_FLAGS = new Set([
  "cif",
  "currency",
  "exchange-rate",
  "regime",
  "vat",
  "sct",
  "as-of",
  "mock",
  "json",
  "base-url",
  "api-key",
  "api-key-env",
]);

export const HS_HELP_TEXT = `dos-law-check hs — Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)

Usage:
  dos-law-check hs --normalize <raw_code> [--json]
  dos-law-check hs search [query] [--query <text>] [--chapter <01-97>] [--level <2|4|6|8>] [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check hs detail <code> [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check hs calc <code> --cif <amount> [--currency <VND|USD>] [--exchange-rate <vnd>] [--regime <MFN|EVFTA|...>] [--vat <pct>] [--sct <pct>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]

Offline Modes (zero network, no API key required):
  --normalize <raw_code>   Validate & normalize a raw HS code to canonical 2/4/6/8 ASCII digits (exit 0 valid, 1 invalid)
  --mock                   Return deterministic offline fixtures for search, detail, or calc

Regimes:
  ${HS_TARIFF_REGIMES.join(", ")}

Security:
  --base-url enforces https:// or loopback http://127.0.0.1 / http://localhost.
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).`;

export function getHsBooleanFlags(): ReadonlySet<string> {
  return HS_BOOLEAN_FLAGS;
}

export function formatHsCodeDigits(code: string): string {
  if (code.length === 2) {
    return code;
  }
  if (code.length === 4) {
    return `${code.slice(0, 2)}.${code.slice(2, 4)}`;
  }
  if (code.length === 6) {
    return `${code.slice(0, 4)}.${code.slice(4, 6)}`;
  }
  if (code.length === 8) {
    return `${code.slice(0, 4)}.${code.slice(4, 6)}.${code.slice(6, 8)}`;
  }
  return code;
}

function createRedactingIo(
  parsed: ParsedCliArgs,
  io: CliIo
): {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
} {
  const rawApiKeyEnv = parsed.flags["api-key-env"];
  const flagApiKeys = !parsed.missingValueFlags.has("api-key")
    ? (parsed.flagValues["api-key"] ?? [])
    : [];
  const envApiKey =
    rawApiKeyEnv && !parsed.missingValueFlags.has("api-key-env")
      ? io.env[rawApiKeyEnv.trim()]
      : undefined;

  const secrets = Array.from(
    new Set(
      [...flagApiKeys, envApiKey, io.env[DEFAULT_API_KEY_ENV]]
        .flatMap((value) => (value ? [value, value.trim()] : []))
        .filter((value) => value.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  const redact = (text: string): string => {
    let out = redactSecrets(text);
    out = out.replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]");
    for (const secret of secrets) {
      out = redactSecrets(out, secret);
    }
    return out;
  };

  return {
    stdout: (line: string) => io.stdout(redact(line)),
    stderr: (line: string) => io.stderr(redact(line)),
  };
}

function parseBooleanFlag(
  parsed: ParsedCliArgs,
  name: string,
  stderr: (line: string) => void
): boolean | null {
  const raw = parsed.flags[name];
  if (raw !== undefined && raw !== "true" && raw !== "false") {
    stderr(`Error: --${name} does not accept a value ("${raw}").`);
    return null;
  }
  return raw === "true";
}

function parseIntInRange(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return null;
  }
  return parsed;
}

function parseFiniteNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseIsoDate(raw: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return null;
  }
  const [yRaw, mRaw, dRaw] = raw.split("-");
  const year = Number(yRaw);
  const month = Number(mRaw);
  const day = Number(dRaw);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return raw;
}

function resolveNetworkClient(
  parsed: ParsedCliArgs,
  io: CliIo,
  stderr: (line: string) => void
): DosLawClient | null {
  const rawBaseUrl = parsed.flags["base-url"] ?? DEFAULT_BASE_URL;
  if (rawBaseUrl.trim().length === 0 || !isAllowedEndpointUrl(rawBaseUrl)) {
    stderr(
      "Error: --base-url must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
    return null;
  }
  const baseUrl = rawBaseUrl.trim().replace(/\/+$/, "");

  const rawApiKeyEnv = parsed.flags["api-key-env"];
  if (rawApiKeyEnv !== undefined && rawApiKeyEnv.trim().length === 0) {
    stderr("Error: --api-key-env requires a non-empty environment variable name.");
    return null;
  }
  const apiKeyEnv = rawApiKeyEnv?.trim() || DEFAULT_API_KEY_ENV;

  const rawApiKey = parsed.flags["api-key"];
  if (rawApiKey !== undefined && rawApiKey.trim().length === 0) {
    stderr("Error: --api-key requires a non-empty API key.");
    return null;
  }

  const resolvedKey =
    rawApiKey !== undefined ? rawApiKey.trim() : io.env[apiKeyEnv]?.trim();
  if (!resolvedKey) {
    stderr(
      `Error: API key is required. Set ${apiKeyEnv} or pass --api-key <key> (or pass --mock for offline fixtures).`
    );
    return null;
  }

  return new DosLawClient({
    apiKey: resolvedKey,
    baseUrl,
    ...(io.fetch ? { fetch: io.fetch } : {}),
  });
}

function formatApiError(action: string, err: unknown): string {
  if (err instanceof DosLawApiError) {
    const meta: string[] = [`HTTP ${err.status}`];
    if (err.code) {
      meta.push(String(err.code));
    }
    if (err.errorType) {
      meta.push(err.errorType);
    }
    const suffix: string[] = [];
    if (err.requestId) {
      suffix.push(`request_id=${err.requestId}`);
    }
    if (err.retryAfterSeconds !== undefined) {
      suffix.push(`retry_after=${err.retryAfterSeconds}s`);
    }
    const suffixText = suffix.length > 0 ? ` [${suffix.join(", ")}]` : "";
    return `Error: hs ${action} failed (${meta.join(", ")}): ${err.message}${suffixText}`;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return `Error: hs ${action} failed: ${msg}`;
}

const MOCK_AS_OF = "2026-12-21";
const MOCK_UPDATED_AT = "2026-12-20T00:00:00.000Z";

const MOCK_HS_CATALOG: readonly HsCodeSummary[] = [
  {
    code: "84713020",
    code_formatted: "8471.30.20",
    parent_code: "847130",
    level: 8,
    chapter: "84",
    description_vi: "Máy tính xách tay kể cả notebook và subnotebook",
    description_en: "Laptops including notebooks and subnotebooks",
    unit_vi: "Cái/chiếc",
    unit_en: "Unit",
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
    source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
    valid_range: ["2023-07-15", null],
    mfn_rate_pct: 0,
    mfn_rate_text: "0%",
    best_fta_regime: "ATIGA",
    best_fta_rate_pct: 0,
    best_fta_rate_text: "0%",
    best_fta_co_form: "Form D",
    updated_at: MOCK_UPDATED_AT,
  },
  {
    code: "09012110",
    code_formatted: "0901.21.10",
    parent_code: "090121",
    level: 8,
    chapter: "09",
    description_vi: "Cà phê đã rang, chưa khử chất caffein, chưa xay",
    description_en: "Coffee, roasted, not decaffeinated, unground",
    unit_vi: "Kg",
    unit_en: "Kg",
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
    source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
    valid_range: ["2023-07-15", null],
    mfn_rate_pct: 30,
    mfn_rate_text: "30%",
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    best_fta_rate_text: "0%",
    best_fta_co_form: "EUR.1 / REX",
    updated_at: MOCK_UPDATED_AT,
  },
  {
    code: "87032351",
    code_formatted: "8703.23.51",
    parent_code: "870323",
    level: 8,
    chapter: "87",
    description_vi: "Xe ô tô chở người loại sedan, dung tích xi lanh trên 1.500 cc đến 2.000 cc",
    description_en: "Motor cars (sedan), cylinder capacity > 1,500 cc to 2,000 cc",
    unit_vi: "Chiếc",
    unit_en: "Unit",
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
    source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
    valid_range: ["2023-07-15", null],
    mfn_rate_pct: 45,
    mfn_rate_text: "45%",
    best_fta_regime: "ATIGA",
    best_fta_rate_pct: 0,
    best_fta_rate_text: "0%",
    best_fta_co_form: "Form D",
    updated_at: MOCK_UPDATED_AT,
  },
];

function buildMockSearchResponse(
  query: HsCodeSearchQuery
): HsCodeSearchResponse {
  const qLower = query.q?.toLowerCase();
  const qDigits = query.q ? query.q.replace(/[. ]+/g, "") : undefined;
  const filtered = MOCK_HS_CATALOG.filter((item) => {
    if (query.chapter !== undefined && item.chapter !== query.chapter) {
      return false;
    }
    if (query.level !== undefined && item.level !== query.level) {
      return false;
    }
    if (qLower !== undefined) {
      const hay = [
        item.code,
        item.code_formatted,
        item.description_vi,
        item.description_en ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(qLower) && !(qDigits && item.code.includes(qDigits))) {
        return false;
      }
    }
    return true;
  });

  const page = query.page ?? 1;
  const limit = query.limit ?? 20;
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit);

  return {
    items,
    total: filtered.length,
    page,
    limit,
    as_of: query.as_of ?? MOCK_AS_OF,
  };
}

function buildMockRatesForCode(
  code: string,
  mfnRatePct: number,
  regimeFilter?: HsTariffRegime
): HsTariffRate[] {
  const allRates: HsTariffRate[] = [
    {
      id: `rate-${code}-mfn`,
      hs_code: code,
      regime: "MFN",
      rate_pct: mfnRatePct,
      rate_text: `${mfnRatePct}%`,
      in_quota_rate_pct: null,
      out_quota_rate_pct: null,
      co_form: null,
      source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
      source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
      notes: "Preferential import tariff (MFN).",
      effective_year: 2026,
      is_overlay: false,
      valid_range: ["2023-07-15", null],
      updated_at: MOCK_UPDATED_AT,
    },
    {
      id: `rate-${code}-evfta`,
      hs_code: code,
      regime: "EVFTA",
      rate_pct: 0,
      rate_text: "0%",
      in_quota_rate_pct: null,
      out_quota_rate_pct: null,
      co_form: "EUR.1 / REX",
      source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
      source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158612",
      notes: "Requires valid EUR.1 or REX self-certification.",
      effective_year: 2026,
      is_overlay: false,
      valid_range: ["2026-01-01", "2026-12-31"],
      updated_at: MOCK_UPDATED_AT,
    },
    {
      id: `rate-${code}-atiga`,
      hs_code: code,
      regime: "ATIGA",
      rate_pct: 0,
      rate_text: "0%",
      in_quota_rate_pct: null,
      out_quota_rate_pct: null,
      co_form: "Form D",
      source_doc_uri: "vn/nd/2022/126-2022-nd-cp",
      source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
      notes: "Requires valid ASEAN C/O Form D.",
      effective_year: 2026,
      is_overlay: false,
      valid_range: ["2026-01-01", "2026-12-31"],
      updated_at: MOCK_UPDATED_AT,
    },
  ];

  if (regimeFilter === undefined) {
    return allRates;
  }
  const matched = allRates.filter((r) => r.regime === regimeFilter);
  if (matched.length > 0) {
    return matched;
  }
  const ratePct =
    regimeFilter === "VAT"
      ? 10
      : regimeFilter === "NORMAL"
        ? Math.round(mfnRatePct * 1.5)
        : 0;
  return [
    {
      id: `rate-${code}-${regimeFilter.toLowerCase()}`,
      hs_code: code,
      regime: regimeFilter,
      rate_pct: ratePct,
      rate_text: `${ratePct}%`,
      in_quota_rate_pct: null,
      out_quota_rate_pct: null,
      co_form: isHsFtaRegime(regimeFilter) ? `C/O ${regimeFilter}` : null,
      source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
      source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
      notes: null,
      effective_year: 2026,
      is_overlay: false,
      valid_range: ["2026-01-01", "2026-12-31"],
      updated_at: MOCK_UPDATED_AT,
    },
  ];
}

function buildMockDetailResponse(
  normalizedCode: string,
  options: { regime?: HsTariffRegime; as_of?: string }
): HsCodeDetail {
  const existing = MOCK_HS_CATALOG.find((item) => item.code === normalizedCode);
  const level = normalizedCode.length as HsCodeLevel;
  const chapter = normalizedCode.slice(0, 2);
  const base: HsCodeSummary = existing ?? {
    code: normalizedCode,
    code_formatted: formatHsCodeDigits(normalizedCode),
    parent_code: level > 2 ? normalizedCode.slice(0, level - 2) : null,
    level,
    chapter,
    description_vi: `Hàng hóa thuộc mã HS ${formatHsCodeDigits(normalizedCode)} (mock fixture)`,
    description_en: `Goods classified under HS ${formatHsCodeDigits(normalizedCode)} (mock fixture)`,
    unit_vi: "Cái/chiếc",
    unit_en: "Unit",
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
    source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
    valid_range: ["2023-07-15", null],
    mfn_rate_pct: 10,
    mfn_rate_text: "10%",
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    best_fta_rate_text: "0%",
    best_fta_co_form: "EUR.1 / REX",
    updated_at: MOCK_UPDATED_AT,
  };

  const mfnRatePct = base.mfn_rate_pct ?? 10;
  const rates = buildMockRatesForCode(normalizedCode, mfnRatePct, options.regime);
  const ftaRates = rates.filter((r) => isHsFtaRegime(r.regime));
  const bestPreferential =
    ftaRates.find((r) => r.regime === "EVFTA") ?? ftaRates[0] ?? null;

  const breadcrumb: HsCodeDetail["breadcrumb"] = [
    {
      code: chapter,
      code_formatted: chapter,
      level: 2,
      description_vi: `Chương ${chapter}`,
      description_en: `Chapter ${chapter}`,
    },
  ];
  if (level >= 4) {
    const code4 = normalizedCode.slice(0, 4);
    breadcrumb.push({
      code: code4,
      code_formatted: formatHsCodeDigits(code4),
      level: 4,
      description_vi: `Nhóm ${formatHsCodeDigits(code4)}`,
      description_en: `Heading ${formatHsCodeDigits(code4)}`,
    });
  }

  return {
    ...base,
    as_of: options.as_of ?? MOCK_AS_OF,
    breadcrumb,
    children: [],
    rates,
    best_preferential_rate: bestPreferential,
  };
}

function buildMockCalculateResponse(
  req: HsTariffCalculateRequest
): HsTariffCalculateResponse {
  const existing = MOCK_HS_CATALOG.find((item) => item.code === req.hs_code);
  const currency: HsTariffCurrency = req.currency ?? "VND";
  const regime: HsTariffRegime = req.regime ?? "MFN";
  const exchangeRateVnd =
    currency === "USD" ? (req.exchange_rate_vnd ?? null) : (req.exchange_rate_vnd ?? null);
  const cifValueVnd =
    currency === "USD" && exchangeRateVnd !== null
      ? Math.round(req.cif_value * exchangeRateVnd)
      : Math.round(req.cif_value);

  const baseMfnRate = existing?.mfn_rate_pct ?? 10;
  const importDutyRatePct =
    regime === "MFN"
      ? baseMfnRate
      : regime === "NORMAL"
        ? Math.round(baseMfnRate * 1.5)
        : 0;
  const importDutyVnd = Math.round((cifValueVnd * importDutyRatePct) / 100);
  const sctRatePct = req.sct_rate_pct ?? 0;
  const sctVnd = Math.round(((cifValueVnd + importDutyVnd) * sctRatePct) / 100);
  const vatRatePct = req.vat_rate_pct ?? 10;
  const vatVnd = Math.round(
    ((cifValueVnd + importDutyVnd + sctVnd) * vatRatePct) / 100
  );
  const totalTaxVnd = importDutyVnd + sctVnd + vatVnd;
  const landedCostVnd = cifValueVnd + totalTaxVnd;

  const coForm =
    regime === "EVFTA"
      ? "EUR.1 / REX"
      : regime === "ATIGA"
        ? "Form D"
        : regime === "MFN" || regime === "NORMAL" || regime === "EXPORT" || regime === "VAT" || regime === "SCT"
          ? null
          : `C/O ${regime}`;

  return {
    hs_code: req.hs_code,
    code_formatted: formatHsCodeDigits(req.hs_code),
    description_vi:
      existing?.description_vi ??
      `Hàng hóa thuộc mã HS ${formatHsCodeDigits(req.hs_code)} (mock fixture)`,
    regime,
    co_form: coForm,
    as_of: req.as_of ?? MOCK_AS_OF,
    cif_value: req.cif_value,
    currency,
    exchange_rate_vnd: exchangeRateVnd,
    cif_value_vnd: cifValueVnd,
    import_duty_rate_pct: importDutyRatePct,
    import_duty_rate_text: `${importDutyRatePct}%`,
    import_duty_vnd: importDutyVnd,
    sct_rate_pct: sctRatePct,
    sct_vnd: sctVnd,
    vat_rate_pct: vatRatePct,
    vat_rate_text: `${vatRatePct}%`,
    vat_vnd: vatVnd,
    total_tax_vnd: totalTaxVnd,
    landed_cost_vnd: landedCostVnd,
    source_doc_uri:
      regime === "EVFTA" ? "vn/nd/2022/116-2022-nd-cp" : "vn/nd/2023/26-2023-nd-cp",
    notes:
      coForm !== null
        ? `Offline mock calculation. Preferential rate requires valid ${coForm}.`
        : "Offline mock calculation.",
  };
}

export function formatHsSearchSummary(output: HsCodeSearchResponse): string {
  const items = Array.isArray(output.items) ? output.items : [];
  const asOfLabel = output.as_of ?? "latest";
  const lines: string[] = [
    `Vietnam HS Codes (as of ${asOfLabel}) — ${output.total} matching item(s) (page ${output.page}, limit ${output.limit})`,
  ];
  if (items.length === 0) {
    lines.push("", "No matching HS codes found.");
    return lines.join("\n");
  }
  lines.push("", "Items:");
  items.forEach((item, idx) => {
    const mfn =
      item.mfn_rate_text ??
      (item.mfn_rate_pct !== undefined && item.mfn_rate_pct !== null
        ? `${item.mfn_rate_pct}%`
        : "n/a");
    const fta = item.best_fta_regime
      ? `${item.best_fta_regime} ${item.best_fta_rate_text ?? (item.best_fta_rate_pct !== undefined && item.best_fta_rate_pct !== null ? `${item.best_fta_rate_pct}%` : "n/a")}${item.best_fta_co_form ? ` (${item.best_fta_co_form})` : ""}`
      : "none";
    lines.push(
      `  ${idx + 1}. ${item.code_formatted} (${item.code}, level ${item.level}, ch.${item.chapter}) — ${item.description_vi}`
    );
    lines.push(`     MFN: ${mfn} | Best FTA: ${fta}`);
  });
  return lines.join("\n");
}

export function formatHsDetailSummary(detail: HsCodeDetail): string {
  const lines: string[] = [
    `HS Code: ${detail.code_formatted} (${detail.code}) — Level ${detail.level}, Chapter ${detail.chapter}`,
    `Description (VI): ${detail.description_vi}`,
  ];
  if (detail.description_en) {
    lines.push(`Description (EN): ${detail.description_en}`);
  }
  if (detail.as_of) {
    lines.push(`As of: ${detail.as_of}`);
  }
  if (detail.source_doc_uri) {
    lines.push(`Source URI: ${detail.source_doc_uri}`);
  }
  if (Array.isArray(detail.rates) && detail.rates.length > 0) {
    lines.push("", "Tariff Rates:");
    for (const rate of detail.rates) {
      const rateLabel =
        rate.rate_text ?? (rate.rate_pct !== null ? `${rate.rate_pct}%` : "n/a");
      const co = rate.co_form ? ` | C/O: ${rate.co_form}` : "";
      lines.push(`  - ${rate.regime}: ${rateLabel}${co}`);
    }
  }
  return lines.join("\n");
}

export function formatHsCalcSummary(result: HsTariffCalculateResponse): string {
  const lines: string[] = [
    `HS Tariff Calculation: ${result.code_formatted} (${result.hs_code}) — Regime: ${result.regime}`,
    `Description: ${result.description_vi}`,
    `CIF: ${result.cif_value} ${result.currency} (${result.cif_value_vnd} VND)`,
    `Import Duty (${result.import_duty_rate_text ?? `${result.import_duty_rate_pct ?? 0}%`}): ${result.import_duty_vnd} VND`,
    `SCT (${result.sct_rate_pct !== null && result.sct_rate_pct !== undefined ? `${result.sct_rate_pct}%` : "n/a"}): ${result.sct_vnd} VND`,
    `VAT (${result.vat_rate_text ?? (result.vat_rate_pct !== null && result.vat_rate_pct !== undefined ? `${result.vat_rate_pct}%` : "n/a")}): ${result.vat_vnd} VND`,
    `Total Tax: ${result.total_tax_vnd} VND`,
    `Landed Cost: ${result.landed_cost_vnd} VND`,
  ];
  if (result.co_form) {
    lines.push(`C/O Form: ${result.co_form}`);
  }
  if (result.source_doc_uri) {
    lines.push(`Legal Basis: ${result.source_doc_uri}`);
  }
  if (result.notes) {
    lines.push(`Notes: ${result.notes}`);
  }
  return lines.join("\n");
}

function validateAllowedFlags(
  parsed: ParsedCliArgs,
  allowed: ReadonlySet<string>,
  label: string,
  stderr: (line: string) => void
): boolean {
  for (const key of Object.keys(parsed.flags)) {
    if (!allowed.has(key)) {
      stderr(`Error: unknown option --${key} for ${label}.`);
      return false;
    }
  }
  for (const missing of parsed.missingValueFlags) {
    stderr(`Error: --${missing} requires a value.`);
    return false;
  }
  return true;
}

export async function runHsCommand(
  parsed: ParsedCliArgs,
  io: CliIo
): Promise<number> {
  const { stdout, stderr } = createRedactingIo(parsed, io);

  // Offline --normalize mode
  if (parsed.flags["normalize"] !== undefined) {
    if (parsed.positional.length > 0) {
      stderr(
        `Error: --normalize cannot be combined with subcommand "${parsed.positional[0]}".`
      );
      return 1;
    }
    if (!validateAllowedFlags(parsed, HS_NORMALIZE_ALLOWED_FLAGS, "hs --normalize", stderr)) {
      return 1;
    }
    const asJson = parseBooleanFlag(parsed, "json", stderr);
    if (asJson === null) {
      return 1;
    }
    const rawCode = parsed.flags["normalize"]!;
    const normalized = normalizeHsCodeInput(rawCode);
    if (normalized === null) {
      const reason =
        "HS code must contain 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators; no Unicode digits, letters, or '..').";
      if (asJson) {
        stdout(
          JSON.stringify(
            {
              valid: false,
              input: rawCode,
              code: null,
              reason,
            },
            null,
            2
          )
        );
      } else {
        stderr(`Error: invalid HS code "${rawCode}". ${reason}`);
      }
      return 1;
    }

    if (asJson) {
      stdout(
        JSON.stringify(
          {
            valid: true,
            input: rawCode,
            code: normalized,
            code_formatted: formatHsCodeDigits(normalized),
            level: normalized.length,
            chapter: normalized.slice(0, 2),
          },
          null,
          2
        )
      );
    } else {
      stdout(normalized);
    }
    return 0;
  }

  const subcommand = parsed.positional[0];
  if (!subcommand) {
    if (Object.keys(parsed.flags).length > 0) {
      stderr(
        "Error: hs requires a subcommand (search, detail, calc) or --normalize <raw_code>."
      );
      return 1;
    }
    stdout(HS_HELP_TEXT);
    return 0;
  }

  if (subcommand === "search") {
    if (!validateAllowedFlags(parsed, HS_SEARCH_ALLOWED_FLAGS, "hs search", stderr)) {
      return 1;
    }
    const asJson = parseBooleanFlag(parsed, "json", stderr);
    const isMock = parseBooleanFlag(parsed, "mock", stderr);
    if (asJson === null || isMock === null) {
      return 1;
    }
    if (parsed.positional.length > 2) {
      stderr(
        `Error: unexpected argument "${parsed.positional[2]}" for hs search.`
      );
      return 1;
    }

    const posQuery = parsed.positional[1];
    const flagQuery = parsed.flags["query"];
    if (posQuery !== undefined && flagQuery !== undefined) {
      stderr("Error: specify search query either positionally or with --query, not both.");
      return 1;
    }
    const rawQuery = posQuery ?? flagQuery;
    let q: string | undefined;
    if (rawQuery !== undefined) {
      const trimmed = rawQuery.trim();
      if (trimmed.length < 1 || trimmed.length > 200) {
        stderr("Error: search query must be between 1 and 200 non-whitespace characters.");
        return 1;
      }
      q = trimmed;
    }

    let chapter: string | undefined;
    if (parsed.flags["chapter"] !== undefined) {
      if (!isValidHsChapter(parsed.flags["chapter"])) {
        stderr("Error: --chapter must be a 2-digit ASCII HS chapter (00..99).");
        return 1;
      }
      chapter = parsed.flags["chapter"].trim();
    }

    let level: HsCodeLevel | undefined;
    if (parsed.flags["level"] !== undefined) {
      const parsedLevel = parseIntInRange(parsed.flags["level"], 2, 8);
      if (parsedLevel === null || !VALID_HS_LEVELS.has(parsedLevel as HsCodeLevel)) {
        stderr(
          `Error: --level must be one of ${HS_CODE_LEVELS.join(", ")}.`
        );
        return 1;
      }
      level = parsedLevel as HsCodeLevel;
    }

    let regime: HsTariffRegime | undefined;
    if (parsed.flags["regime"] !== undefined) {
      const rawRegime = parsed.flags["regime"];
      if (!VALID_HS_REGIMES.has(rawRegime as HsTariffRegime)) {
        stderr(
          `Error: invalid --regime "${rawRegime}". Expected one of: ${HS_TARIFF_REGIMES.join(", ")}.`
        );
        return 1;
      }
      regime = rawRegime as HsTariffRegime;
    }

    let asOf: string | undefined;
    if (parsed.flags["as-of"] !== undefined) {
      const parsedDate = parseIsoDate(parsed.flags["as-of"]);
      if (parsedDate === null) {
        stderr("Error: --as-of must be a valid ISO date (YYYY-MM-DD).");
        return 1;
      }
      asOf = parsedDate;
    }

    let page: number | undefined;
    if (parsed.flags["page"] !== undefined) {
      const parsedPage = parseIntInRange(parsed.flags["page"], 1, 200);
      if (parsedPage === null) {
        stderr("Error: --page must be an integer between 1 and 200.");
        return 1;
      }
      page = parsedPage;
    }

    let limit: number | undefined;
    if (parsed.flags["limit"] !== undefined) {
      const parsedLimit = parseIntInRange(parsed.flags["limit"], 1, 50);
      if (parsedLimit === null) {
        stderr("Error: --limit must be an integer between 1 and 50.");
        return 1;
      }
      limit = parsedLimit;
    }

    const queryPayload: HsCodeSearchQuery = {
      ...(q !== undefined ? { q } : {}),
      ...(chapter !== undefined ? { chapter } : {}),
      ...(level !== undefined ? { level } : {}),
      ...(regime !== undefined ? { regime } : {}),
      ...(asOf !== undefined ? { as_of: asOf } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(limit !== undefined ? { limit } : {}),
    };

    if (isMock) {
      const mockResult = buildMockSearchResponse(queryPayload);
      stdout(asJson ? JSON.stringify(mockResult, null, 2) : formatHsSearchSummary(mockResult));
      return 0;
    }

    const client = resolveNetworkClient(parsed, io, stderr);
    if (!client) {
      return 1;
    }
    try {
      const response = await client.searchHsCodes(queryPayload);
      stdout(asJson ? JSON.stringify(response, null, 2) : formatHsSearchSummary(response));
      return 0;
    } catch (err) {
      stderr(formatApiError("search", err));
      return 1;
    }
  }

  if (subcommand === "detail") {
    if (!validateAllowedFlags(parsed, HS_DETAIL_ALLOWED_FLAGS, "hs detail", stderr)) {
      return 1;
    }
    const asJson = parseBooleanFlag(parsed, "json", stderr);
    const isMock = parseBooleanFlag(parsed, "mock", stderr);
    if (asJson === null || isMock === null) {
      return 1;
    }
    const rawCode = parsed.positional[1];
    if (!rawCode) {
      stderr("Error: hs detail requires a <code> argument (e.g., 8471.30.20).");
      return 1;
    }
    if (parsed.positional.length > 2) {
      stderr(
        `Error: unexpected argument "${parsed.positional[2]}" for hs detail.`
      );
      return 1;
    }

    const normalizedCode = normalizeHsCodeInput(rawCode);
    if (normalizedCode === null) {
      stderr(
        `Error: invalid HS code "${rawCode}". Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators).`
      );
      return 1;
    }

    let regime: HsTariffRegime | undefined;
    if (parsed.flags["regime"] !== undefined) {
      const rawRegime = parsed.flags["regime"];
      if (!VALID_HS_REGIMES.has(rawRegime as HsTariffRegime)) {
        stderr(
          `Error: invalid --regime "${rawRegime}". Expected one of: ${HS_TARIFF_REGIMES.join(", ")}.`
        );
        return 1;
      }
      regime = rawRegime as HsTariffRegime;
    }

    let asOf: string | undefined;
    if (parsed.flags["as-of"] !== undefined) {
      const parsedDate = parseIsoDate(parsed.flags["as-of"]);
      if (parsedDate === null) {
        stderr("Error: --as-of must be a valid ISO date (YYYY-MM-DD).");
        return 1;
      }
      asOf = parsedDate;
    }

    const detailOptions = {
      ...(regime !== undefined ? { regime } : {}),
      ...(asOf !== undefined ? { as_of: asOf } : {}),
    };

    if (isMock) {
      const mockDetail = buildMockDetailResponse(normalizedCode, detailOptions);
      stdout(asJson ? JSON.stringify(mockDetail, null, 2) : formatHsDetailSummary(mockDetail));
      return 0;
    }

    const client = resolveNetworkClient(parsed, io, stderr);
    if (!client) {
      return 1;
    }
    try {
      const detail = await client.getHsCodeDetail(normalizedCode, detailOptions);
      stdout(asJson ? JSON.stringify(detail, null, 2) : formatHsDetailSummary(detail));
      return 0;
    } catch (err) {
      stderr(formatApiError("detail", err));
      return 1;
    }
  }

  if (subcommand === "calc") {
    if (!validateAllowedFlags(parsed, HS_CALC_ALLOWED_FLAGS, "hs calc", stderr)) {
      return 1;
    }
    const asJson = parseBooleanFlag(parsed, "json", stderr);
    const isMock = parseBooleanFlag(parsed, "mock", stderr);
    if (asJson === null || isMock === null) {
      return 1;
    }
    const rawCode = parsed.positional[1];
    if (!rawCode) {
      stderr("Error: hs calc requires a <code> argument (e.g., 8471.30.20).");
      return 1;
    }
    if (parsed.positional.length > 2) {
      stderr(
        `Error: unexpected argument "${parsed.positional[2]}" for hs calc.`
      );
      return 1;
    }

    const normalizedCode = normalizeHsCodeInput(rawCode);
    if (normalizedCode === null) {
      stderr(
        `Error: invalid HS code "${rawCode}". Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators).`
      );
      return 1;
    }

    const rawCif = parsed.flags["cif"];
    if (rawCif === undefined) {
      stderr("Error: hs calc requires --cif <amount>.");
      return 1;
    }
    const cifValue = parseFiniteNumber(rawCif);
    if (cifValue === null || cifValue <= 0 || cifValue > 1e15) {
      stderr(
        "Error: --cif must be a finite positive number less than or equal to 1e15."
      );
      return 1;
    }

    let currency: HsTariffCurrency = "VND";
    if (parsed.flags["currency"] !== undefined) {
      const rawCurrency = parsed.flags["currency"];
      if (!VALID_HS_CURRENCIES.has(rawCurrency as HsTariffCurrency)) {
        stderr(
          `Error: invalid --currency "${rawCurrency}". Expected one of: ${HS_TARIFF_CURRENCIES.join(", ")}.`
        );
        return 1;
      }
      currency = rawCurrency as HsTariffCurrency;
    }

    let exchangeRateVnd: number | undefined;
    if (parsed.flags["exchange-rate"] !== undefined) {
      const parsedRate = parseFiniteNumber(parsed.flags["exchange-rate"]);
      if (parsedRate === null || parsedRate <= 0 || parsedRate > 1e9) {
        stderr(
          "Error: --exchange-rate must be a finite positive number less than or equal to 1e9."
        );
        return 1;
      }
      exchangeRateVnd = parsedRate;
    }

    if (currency === "USD" && exchangeRateVnd === undefined) {
      stderr(
        "Error: --exchange-rate is required when --currency is 'USD'."
      );
      return 1;
    }

    let regime: HsTariffRegime = "MFN";
    if (parsed.flags["regime"] !== undefined) {
      const rawRegime = parsed.flags["regime"];
      if (!VALID_HS_REGIMES.has(rawRegime as HsTariffRegime)) {
        stderr(
          `Error: invalid --regime "${rawRegime}". Expected one of: ${HS_TARIFF_REGIMES.join(", ")}.`
        );
        return 1;
      }
      regime = rawRegime as HsTariffRegime;
    }

    let vatRatePct: number | undefined;
    if (parsed.flags["vat"] !== undefined) {
      const parsedVat = parseFiniteNumber(parsed.flags["vat"]);
      if (parsedVat === null || parsedVat < 0 || parsedVat > 100) {
        stderr("Error: --vat must be a finite number between 0 and 100.");
        return 1;
      }
      vatRatePct = parsedVat;
    }

    let sctRatePct: number | undefined;
    if (parsed.flags["sct"] !== undefined) {
      const parsedSct = parseFiniteNumber(parsed.flags["sct"]);
      if (parsedSct === null || parsedSct < 0 || parsedSct > 500) {
        stderr("Error: --sct must be a finite number between 0 and 500.");
        return 1;
      }
      sctRatePct = parsedSct;
    }

    let asOf: string | undefined;
    if (parsed.flags["as-of"] !== undefined) {
      const parsedDate = parseIsoDate(parsed.flags["as-of"]);
      if (parsedDate === null) {
        stderr("Error: --as-of must be a valid ISO date (YYYY-MM-DD).");
        return 1;
      }
      asOf = parsedDate;
    }

    const calcRequest: HsTariffCalculateRequest = {
      hs_code: normalizedCode,
      cif_value: cifValue,
      currency,
      ...(exchangeRateVnd !== undefined
        ? { exchange_rate_vnd: exchangeRateVnd }
        : {}),
      regime,
      ...(vatRatePct !== undefined ? { vat_rate_pct: vatRatePct } : {}),
      ...(sctRatePct !== undefined ? { sct_rate_pct: sctRatePct } : {}),
      ...(asOf !== undefined ? { as_of: asOf } : {}),
    };

    if (isMock) {
      const mockCalc = buildMockCalculateResponse(calcRequest);
      stdout(asJson ? JSON.stringify(mockCalc, null, 2) : formatHsCalcSummary(mockCalc));
      return 0;
    }

    const client = resolveNetworkClient(parsed, io, stderr);
    if (!client) {
      return 1;
    }
    try {
      const response = await client.calculateHsTariff(calcRequest);
      stdout(asJson ? JSON.stringify(response, null, 2) : formatHsCalcSummary(response));
      return 0;
    } catch (err) {
      stderr(formatApiError("calc", err));
      return 1;
    }
  }

  stderr(
    `Error: unknown hs subcommand "${subcommand}". Expected search, detail, calc, or --normalize <raw_code>.`
  );
  return 1;
}
