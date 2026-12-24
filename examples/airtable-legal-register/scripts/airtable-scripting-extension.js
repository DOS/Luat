/**
 * Airtable Scripting Extension & Airtable Automation ("Run a script") sync runner
 * for DOS Legal Core (`https://api.dos.ai/v1/law`) -> Airtable Legal Register.
 *
 * Security & Idempotency guarantees:
 * - Zero third-party dependencies (runs natively in Airtable Scripting Extension & Automations)
 * - Strict URL allowlist (`https://api.dos.ai/v1/law`, `https://dichvucong.gov.vn/`, `*.gov.vn`, `vbpl.vn`, `quochoi.vn`)
 * - Fail-closed on HTTP 3xx redirects (`redirect: "manual"`) and malformed ProcedureDetail payloads
 * - Secret redaction (`DOS_API_KEY`, `Bearer ...`) on every error/output path
 * - Deterministic SHA-256 `Sync Hash` excluding `asOfDate` (defaults to `Asia/Ho_Chi_Minh`)
 *   so consecutive daily runs with unchanged legal state perform 0 record updates
 * - Batches `updateRecordsAsync` in chunks of up to 50 records (Airtable Scripting SDK limit)
 * - Bilingual EN/VI non-legal / non-tax / non-professional-advice disclaimer
 *
 * @license Apache-2.0
 */

const DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
const DVCQG_PORTAL_PREFIX = "https://dichvucong.gov.vn/";
const DEFAULT_TABLE_NAME = "Legal Register";
const SCRIPTING_FLUSH_BATCH_SIZE = 10;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. " +
    "Verify statutory effectiveness, Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, " +
    "and HS/FTA tariff rulings with Vietnam Customs or a licensed professional before acting.",
  vi:
    "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. " +
    "Vui lòng đối chiếu hiệu lực văn bản, Thủ tục hành chính (TTHC) tại https://dichvucong.gov.vn/ " +
    "và biểu thuế HS/FTA với Cơ quan Hải quan Việt Nam hoặc chuyên gia có giấy phép trước khi áp dụng.",
});

const COMPLIANCE_STATUS_MAP = Object.freeze({
  effective: "Effective",
  amended: "Amended",
  expired: "Expired",
  not_yet_effective: "Not Yet Effective",
  drift_alert: "Drift Alert",
  tariff_active: "Tariff Active",
  action_required: "Action Required",
});

const EFFECTIVENESS_LABELS_VI = Object.freeze({
  effective: "Còn hiệu lực",
  amended: "Sửa đổi một phần",
  expired: "Hết hiệu lực",
  not_yet_effective: "Chưa có hiệu lực",
});

const ALLOWED_DOS_HOSTS = new Set(["api.dos.ai", "beta-api.dos.ai"]);
const ALLOWED_GOV_APEX_HOSTS = new Set(["vbpl.vn", "quochoi.vn"]);
const HS_TARIFF_REGIME_SET = new Set([
  "MFN", "NORMAL", "EXPORT", "VAT", "SCT", "ATIGA", "ACFTA", "AJCEP",
  "VJEPA", "AKFTA", "AANZFTA", "AIFTA", "VKFTA", "VCFTA", "VN_EAEU",
  "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA",
]);

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_URI_RE =
  /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;

function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/\bpat_[A-Za-z0-9_.-]+/g, "pat_[REDACTED]")
    .replace(/\bpat[A-Za-z0-9]{10,}(?:\.[A-Za-z0-9_-]{8,})?/g, "pat[REDACTED]");

  for (const secret of extraSecrets) {
    if (typeof secret === "string" && secret.trim().length >= 6) {
      out = out.replaceAll(secret.trim(), "[REDACTED]");
    }
  }
  return out;
}

function formatVietnamIsoDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

function validateIsoDate(rawDate) {
  if (typeof rawDate !== "string" || !ISO_DATE_RE.test(rawDate.trim())) {
    throw new Error("as_of_date must be an ISO date in YYYY-MM-DD format");
  }
  const trimmed = rawDate.trim();
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`as_of_date "${trimmed}" is not a valid calendar date`);
  }
  return trimmed;
}

function sanitizeDvcqgUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || CONTROL_OR_SPACE_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
      !parsed.href.startsWith(DVCQG_PORTAL_PREFIX)
    ) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function sanitizeOfficialLegalUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || CONTROL_OR_SPACE_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname.toLowerCase();
    const isGovVn = host.endsWith(".gov.vn") && host.length > ".gov.vn".length;
    const isAllowedApex =
      ALLOWED_GOV_APEX_HOSTS.has(host) ||
      Array.from(ALLOWED_GOV_APEX_HOSTS).some((apex) => host.endsWith(`.${apex}`));
    if (!isGovVn && !isAllowedApex && !ALLOWED_DOS_HOSTS.has(host)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function resolveSafeSourceUrl(record) {
  if (!record?.sourceUrl) return null;
  return record.itemType === "TTHC Procedure"
    ? sanitizeDvcqgUrl(record.sourceUrl)
    : sanitizeOfficialLegalUrl(record.sourceUrl);
}

function formatValidRange(validRange) {
  if (!Array.isArray(validRange) || validRange.length < 2) return "N/A";
  return `${validRange[0] || "..."} -> ${validRange[1] || "present"}`;
}

/**
 * Pure-JS FIPS 180-4 SHA-256 fallback for Airtable Automation isolates without `crypto.subtle`.
 * Produces bit-for-bit identical hex output to Node's `node:crypto` SHA-256.
 */
function sha256HexSync(asciiOrUtf8) {
  const bytes = [];
  for (let i = 0; i < asciiOrUtf8.length; i += 1) {
    let code = asciiOrUtf8.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < asciiOrUtf8.length) {
      const next = asciiOrUtf8.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f)
        );
      } else {
        bytes.push(0xef, 0xbf, 0xbd);
      }
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }

  const maxWord = 4294967296;
  const primes = [];
  for (let candidate = 2; primes.length < 64; candidate += 1) {
    let isPrime = true;
    for (let d = 2; d * d <= candidate; d += 1) {
      if (candidate % d === 0) {
        isPrime = false;
        break;
      }
    }
    if (isPrime) primes.push(candidate);
  }
  const hash = primes.slice(0, 8).map((p) => (Math.pow(p, 1 / 2) * maxWord) >>> 0);
  const k = primes.map((p) => (Math.pow(p, 1 / 3) * maxWord) >>> 0);

  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hiLen = Math.floor(bitLen / maxWord);
  const loLen = bitLen >>> 0;
  bytes.push(
    (hiLen >>> 24) & 0xff, (hiLen >>> 16) & 0xff, (hiLen >>> 8) & 0xff, hiLen & 0xff,
    (loLen >>> 24) & 0xff, (loLen >>> 16) & 0xff, (loLen >>> 8) & 0xff, loLen & 0xff
  );

  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const w = new Uint32Array(64);

  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + k[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0; hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0; hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0; hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0; hash[7] = (hash[7] + h) >>> 0;
  }

  return hash.map((word) => word.toString(16).padStart(8, "0")).join("");
}

function computeSyncHash(record) {
  const canonical = {
    externalKey: String(record.externalKey || ""),
    itemType: String(record.itemType || ""),
    name: String(record.name || record.title || record.reference || ""),
    reference: String(record.reference || ""),
    owner: String(record.owner || ""),
    complianceStatus: COMPLIANCE_STATUS_MAP[record.effectivenessStatus] || "Action Required",
    hasDriftAlert: Boolean(record.hasDriftAlert),
    driftSummary: String(record.driftSummary || ""),
    validRange: String(record.validRange || ""),
    tariffSummary: String(record.tariffSummary || ""),
    sourceUrl: resolveSafeSourceUrl(record),
  };
  return sha256HexSync(JSON.stringify(canonical));
}

async function fetchDosJson(httpFetch, apiKey, pathWithQuery, method = "GET", body = undefined) {
  const url = `${DOS_LAW_BASE_URL}${pathWithQuery}`;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !ALLOWED_DOS_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error("Blocked non-allowlisted DOS Legal Core URL");
  }

  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
  const init = { method, headers, redirect: "manual" };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  const res = await httpFetch(url, init);
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    throw new Error(`Blocked unexpected HTTP redirect (${res.status}) from DOS Legal Core`);
  }
  const text = await res.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new Error(`DOS API response exceeded maximum allowed size (${MAX_RESPONSE_BYTES} bytes)`);
  }
  if (!res.ok) {
    throw new Error(redactSecrets(`DOS API HTTP ${res.status}: ${text.slice(0, 240)}`, [apiKey]));
  }
  return JSON.parse(text);
}

function parseWatchRow(record) {
  const externalKey = String(record.getCellValueAsString("External Key") || "").trim();
  const name = String(record.getCellValueAsString("Name") || "").trim();
  const owner = String(record.getCellValueAsString("Owner") || "").trim() || "Unassigned";
  const existingHash = String(record.getCellValueAsString("Sync Hash") || "").trim();
  if (!externalKey) return null;

  if (externalKey.startsWith("law:")) {
    const uri = externalKey.slice(4).trim();
    if (!CANONICAL_URI_RE.test(uri)) throw new Error(`Invalid Canonical URI in External Key: ${externalKey}`);
    return { id: record.id, kind: "law", uri, externalKey, name: name || uri, owner, existingHash };
  }
  if (externalKey.startsWith("tthc:")) {
    const code = externalKey.slice(5).trim();
    if (!PROCEDURE_CODE_OR_SLUG_RE.test(code)) throw new Error(`Invalid TTHC code in External Key: ${externalKey}`);
    return { id: record.id, kind: "tthc", code, externalKey, name, owner, existingHash };
  }
  if (externalKey.startsWith("hs:")) {
    const parts = externalKey.slice(3).split(":");
    if (parts.length > 2) {
      throw new Error(`Invalid HS External Key format (too many segments): ${externalKey}`);
    }
    const rawCode = (parts[0] || "").trim();
    if (!HS_CODE_GROUPED_RE.test(rawCode)) throw new Error(`Invalid HS code in External Key: ${externalKey}`);
    const code = rawCode.replace(/[.\s]/g, "");
    if (!HS_CODE_DIGITS_RE.test(code)) throw new Error(`Invalid HS digits in External Key: ${externalKey}`);
    const rawRegime = (parts[1] || "ALL").trim().toUpperCase();
    const regime = rawRegime === "ALL" ? null : rawRegime;
    if (regime && !HS_TARIFF_REGIME_SET.has(regime)) throw new Error(`Unsupported HS regime: ${regime}`);
    return {
      id: record.id,
      kind: "hs",
      code,
      regime,
      externalKey: `hs:${code}:${regime || "ALL"}`,
      name,
      owner,
      existingHash,
    };
  }
  return null;
}

async function runAirtableLegalRegisterSync({
  airtableBase = typeof base !== "undefined" ? base : null,
  airtableInput = typeof input !== "undefined" ? input : null,
  airtableOutput = typeof output !== "undefined" ? output : null,
  httpFetch = typeof remoteFetchAsync === "function" ? remoteFetchAsync : globalThis.fetch,
  tableName = DEFAULT_TABLE_NAME,
  asOfDate = formatVietnamIsoDate(),
  flushBatchSize = SCRIPTING_FLUSH_BATCH_SIZE,
  failOnErrors = true,
} = {}) {
  if (!airtableBase) throw new Error("Airtable global `base` is not available");
  const validAsOfDate = validateIsoDate(asOfDate);
  const apiKey =
    (airtableInput && typeof airtableInput.secret === "function"
      ? airtableInput.secret("DOS_API_KEY")
      : airtableInput && typeof airtableInput.textAsync === "function"
        ? await airtableInput.textAsync("Enter DOS_API_KEY (dos_sk_...):")
        : ""
    )?.trim() || "";

  if (!apiKey) {
    throw new Error("DOS_API_KEY secret is required");
  }

  const table = airtableBase.getTable(tableName);
  const query = await table.selectRecordsAsync({
    fields: ["Name", "External Key", "Owner", "Sync Hash"],
  });

  const disclaimerText = `EN: ${BILINGUAL_DISCLAIMER.en}\nVI: ${BILINGUAL_DISCLAIMER.vi}`;
  const effectiveFlushSize = Math.max(1, Math.min(50, Number(flushBatchSize) || SCRIPTING_FLUSH_BATCH_SIZE));
  const pendingUpdates = [];
  const summary = { asOfDate: validAsOfDate, total: 0, updated: 0, unchanged: 0, driftAlerts: 0, errors: [] };

  const flushPendingUpdates = async () => {
    while (pendingUpdates.length > 0) {
      const batch = pendingUpdates.splice(0, effectiveFlushSize);
      try {
        await table.updateRecordsAsync(batch);
        summary.updated += batch.length;
      } catch (err) {
        const msg = redactSecrets(err?.message || String(err), [apiKey]);
        for (const item of batch) {
          const key = item.fields?.["External Key"] || item.id;
          summary.errors.push(`${key}: Airtable update failed (${msg})`);
        }
      }
    }
  };

  for (const row of query.records) {
    let watched;
    try {
      watched = parseWatchRow(row);
    } catch (err) {
      summary.errors.push(redactSecrets(err?.message || String(err), [apiKey]));
      continue;
    }
    if (!watched) continue;
    summary.total += 1;

    try {
      let normalized;
      if (watched.kind === "law") {
        const data = await fetchDosJson(httpFetch, apiKey, "/effectiveness", "POST", {
          doc_uri_or_node_uri: watched.uri,
          as_of_date: validAsOfDate,
        });
        if (
          !data ||
          typeof data !== "object" ||
          typeof data.effectiveness_status !== "string" ||
          !Object.hasOwn(EFFECTIVENESS_LABELS_VI, data.effectiveness_status) ||
          !Array.isArray(data.modifying_edges) ||
          !Array.isArray(data.warnings)
        ) {
          throw new Error(`Invalid CheckEffectivenessResponse payload for ${watched.uri}`);
        }
        const status = data.effectiveness_status;
        const edges = data.modifying_edges;
        const warnings = data.warnings;
        const hasDriftAlert = status !== "effective" || edges.length > 0;
        const warningSuffix = warnings.length > 0 ? `\nWarnings: ${warnings.join(" | ")}` : "";
        normalized = {
          itemType: "Law",
          externalKey: watched.externalKey,
          name: watched.name,
          reference: watched.uri,
          owner: watched.owner,
          asOfDate: data.as_of_date || validAsOfDate,
          effectivenessStatus: status,
          validRange: formatValidRange(data.valid_range),
          hasDriftAlert,
          driftSummary: hasDriftAlert
            ? [
                `Status: ${status} (${EFFECTIVENESS_LABELS_VI[status] || status})`,
                edges.length > 0
                  ? `Modifying edges (${edges.length}): ${edges
                      .slice(0, 5)
                      .map((e) => `${e.relation_type} by ${e.source_node_uri} (${e.effective_from})`)
                      .join("; ")}`
                  : null,
                warnings.length > 0 ? `Warnings: ${warnings.join(" | ")}` : null,
              ]
                .filter(Boolean)
                .join("\n")
            : `No drift detected — statute is effective at as_of_date.${warningSuffix}`,
          tariffSummary: "",
          sourceUrl: sanitizeOfficialLegalUrl(data.source_url),
        };
      } else if (watched.kind === "tthc") {
        const q = new URLSearchParams({ as_of_date: validAsOfDate });
        const data = await fetchDosJson(
          httpFetch,
          apiKey,
          `/procedures/${encodeURIComponent(watched.code)}?${q.toString()}`
        );
        if (
          !data ||
          !Array.isArray(data.legal_bases) ||
          typeof data.has_drift_alert !== "boolean" ||
          typeof data.legal_basis_count !== "number" ||
          typeof data.linked_legal_basis_count !== "number"
        ) {
          throw new Error(`Invalid ProcedureDetail payload for ${watched.code}`);
        }
        const alerts = data.legal_bases
          .filter(
            (b) =>
              b &&
              (b.drift_alert ||
                b.drift_severity ||
                b.is_partially_repealed ||
                (b.effectiveness_status && b.effectiveness_status !== "effective"))
          )
          .map((b) => {
            const sev =
              (typeof b.drift_severity === "string" && b.drift_severity) ||
              (b.is_partially_repealed
                ? "partially_repealed"
                : b.effectiveness_status && b.effectiveness_status !== "effective"
                  ? b.effectiveness_status
                  : "amended");
            const docNum = String(b.doc_number || b.raw_code || "unknown");
            const msg =
              typeof b.drift_message === "string" && b.drift_message.trim()
                ? b.drift_message.trim()
                : `${docNum}: ${sev || "drift detected"}`;
            return `[${sev}] ${docNum}: ${msg}`;
          });
        const hasDriftAlert = data.has_drift_alert || alerts.length > 0;
        const unverified =
          data.legal_basis_count === 0 ||
          data.linked_legal_basis_count < data.legal_basis_count ||
          data.legal_bases.some((b) => b && b.effectiveness_status == null);
        normalized = {
          itemType: "TTHC Procedure",
          externalKey: watched.externalKey,
          name: watched.name || String(data.name || watched.code),
          reference: String(data.procedure_code || watched.code),
          owner: watched.owner,
          asOfDate: data.as_of_date || validAsOfDate,
          effectivenessStatus: hasDriftAlert ? "drift_alert" : unverified ? "action_required" : "effective",
          validRange: data.decision_date ? `${data.decision_date} -> present` : "N/A",
          hasDriftAlert,
          driftSummary: hasDriftAlert
            ? alerts.slice(0, 8).join("\n") || "Legal-basis drift flagged by DOS Legal Core."
            : unverified
              ? data.legal_basis_count === 0
                ? "Unverified legal bases: procedure reports 0 legal bases; manual DVCQG review required."
                : `Unverified legal bases: ${data.linked_legal_basis_count}/${data.legal_basis_count} linked bases (or null effectiveness status).`
              : `All ${data.linked_legal_basis_count}/${data.legal_basis_count} linked legal bases effective.`,
          tariffSummary: "",
          sourceUrl: sanitizeDvcqgUrl(data.source_url),
        };
      } else {
        const q = new URLSearchParams({ as_of_date: validAsOfDate });
        if (watched.regime) q.set("regime", watched.regime);
        const data = await fetchDosJson(
          httpFetch,
          apiKey,
          `/hs-codes/${encodeURIComponent(watched.code)}?${q.toString()}`
        );
        if (
          !data ||
          typeof data !== "object" ||
          typeof data.code !== "string" ||
          !data.code.trim() ||
          !Array.isArray(data.rates)
        ) {
          throw new Error(`Invalid HsCodeDetail payload for ${watched.code}`);
        }
        const rates = data.rates;
        const matched = watched.regime
          ? rates.find((r) => String(r?.regime || "").toUpperCase() === watched.regime)
          : null;
        const formatted = String(data.code_formatted || watched.code);
        const missingRegime = Boolean(watched.regime && !matched);
        const noActiveRates = rates.length === 0;
        const needsAction = missingRegime || noActiveRates;
        const mfn = data.mfn_rate_text || (typeof data.mfn_rate_pct === "number" ? `${data.mfn_rate_pct}%` : "N/A");
        const bestFta = data.best_fta_regime
          ? `${data.best_fta_regime}: ${
              data.best_fta_rate_text ||
              (typeof data.best_fta_rate_pct === "number" ? `${data.best_fta_rate_pct}%` : "N/A")
            }${data.best_fta_co_form ? ` (C/O ${data.best_fta_co_form})` : ""}`
          : "None";
        const requestedSummary = watched.regime
          ? matched
            ? `Requested ${watched.regime}: ${
                matched.rate_text || (typeof matched.rate_pct === "number" ? `${matched.rate_pct}%` : "N/A")
              }${matched.co_form ? ` (C/O ${matched.co_form})` : ""}`
            : `Requested ${watched.regime}: no active rate`
          : null;
        const effectiveDoc = matched?.source_doc_uri || data.source_doc_uri || null;
        const usedFallbackDoc = Boolean(matched && !matched.source_doc_uri && data.source_doc_uri);
        const effectiveUrl =
          matched?.source_url ||
          (!matched || usedFallbackDoc || (matched.source_doc_uri && matched.source_doc_uri === data.source_doc_uri)
            ? data.source_url
            : null);
        const effectiveRange =
          Array.isArray(matched?.valid_range) && matched.valid_range.length >= 2
            ? matched.valid_range
            : data.valid_range;
        normalized = {
          itemType: "HS / FTA Tariff",
          externalKey: watched.externalKey,
          name: watched.name || String(data.description_vi || data.description_en || formatted),
          reference: formatted,
          owner: watched.owner,
          asOfDate: validAsOfDate,
          effectivenessStatus: needsAction ? "action_required" : "tariff_active",
          validRange: formatValidRange(effectiveRange),
          hasDriftAlert: needsAction,
          driftSummary: missingRegime
            ? `Requested regime ${watched.regime} has no active tariff schedule for HS ${formatted}.`
            : noActiveRates
              ? `No active tariff rate entries returned for HS ${formatted}.`
              : `Active Vietnam tariff schedule (${rates.length} rate entries).`,
          tariffSummary: [
            requestedSummary,
            `MFN: ${mfn}`,
            `Best FTA: ${bestFta}`,
            effectiveDoc
              ? usedFallbackDoc
                ? `Basis (fallback HS decree): ${effectiveDoc}`
                : `Basis: ${effectiveDoc}`
              : null,
          ]
            .filter(Boolean)
            .join(" | "),
          sourceUrl: sanitizeOfficialLegalUrl(effectiveUrl),
        };
      }

      if (normalized.hasDriftAlert) summary.driftAlerts += 1;
      const syncHash = computeSyncHash(normalized);
      if (watched.existingHash && watched.existingHash === syncHash) {
        summary.unchanged += 1;
        continue;
      }

      pendingUpdates.push({
        id: watched.id,
        fields: {
          Name: normalized.name,
          "External Key": normalized.externalKey,
          "Item Type": { name: normalized.itemType },
          Reference: normalized.reference,
          Owner: normalized.owner,
          "Compliance Status": {
            name: COMPLIANCE_STATUS_MAP[normalized.effectivenessStatus] || "Action Required",
          },
          "Drift Alert": Boolean(normalized.hasDriftAlert),
          "Drift Summary": normalized.driftSummary,
          "As Of Date": normalized.asOfDate,
          "Valid Range": normalized.validRange,
          "Tariff Summary": normalized.tariffSummary,
          "Source URL": resolveSafeSourceUrl(normalized),
          "Sync Hash": syncHash,
          Disclaimer: disclaimerText,
        },
      });
      if (pendingUpdates.length >= effectiveFlushSize) {
        await flushPendingUpdates();
      }
    } catch (err) {
      summary.errors.push(
        redactSecrets(`${watched.externalKey}: ${err?.message || String(err)}`, [apiKey])
      );
    }
  }

  await flushPendingUpdates();

  for (const errMsg of summary.errors) {
    console.error(`[DOS Legal Core Sync Error] ${errMsg}`);
  }

  if (airtableOutput && typeof airtableOutput.markdown === "function") {
    const errorBlock =
      summary.errors.length > 0
        ? `\n#### Errors (${summary.errors.length})\n${summary.errors.map((e) => `- ${e}`).join("\n")}\n`
        : "";
    airtableOutput.markdown(
      `### DOS Legal Core Sync Complete (${summary.asOfDate})\n` +
        `- **Total:** ${summary.total} | **Updated:** ${summary.updated} | **Unchanged:** ${summary.unchanged} | **Drift Alerts:** ${summary.driftAlerts} | **Errors:** ${summary.errors.length}\n` +
        errorBlock +
        `\n> ${BILINGUAL_DISCLAIMER.en}\n>\n> ${BILINGUAL_DISCLAIMER.vi}`
    );
  }

  if (failOnErrors && summary.errors.length > 0) {
    throw new Error(
      redactSecrets(
        `DOS Legal Core sync completed with ${summary.errors.length} error(s): ${summary.errors.slice(0, 5).join(" | ")}`,
        [apiKey]
      )
    );
  }

  return summary;
}

if (typeof base !== "undefined" && typeof input !== "undefined") {
  await runAirtableLegalRegisterSync({ failOnErrors: true });
}
