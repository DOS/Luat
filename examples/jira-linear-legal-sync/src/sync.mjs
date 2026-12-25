/**
 * Canonical 4-branch DOS Legal Watch `WebhookEvent` normalization, deterministic
 * external labels & Sync Hash (excluding volatile query date; `Asia/Ho_Chi_Minh`
 * default per #546), and Jira Cloud + Linear sync orchestrator.
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_CASE_LAW_ORIGIN,
  CANONICAL_DVCQG_ORIGIN,
  CANONICAL_LUAT_ORIGIN,
  buildCanonicalLuatUrl,
  formatVietnamIsoDate,
  sanitizeAllowedReferenceUrl,
  validateIsoDate,
} from "./security.mjs";
import { validateWebhookEvent } from "./webhook.mjs";
import { upsertJiraIssue } from "./jira-client.mjs";
import { upsertLinearIssue } from "./linear-client.mjs";

export const VALID_PROVIDERS = Object.freeze(new Set(["jira", "linear", "both"]));

const TAX_STATUS_DESCRIPTIONS = Object.freeze({
  "00": "Active taxpayer (00)",
  "01": "Ceased operations, tax code closed (01)",
  "03": "Ceased operations & tax code closed (03)",
  "04": "Operating (no business registration certificate) (04)",
  "05": "Temporarily suspended operations (05)",
  "06": "Not operating at registered address (06)",
  unknown: "Unknown taxpayer status",
});

const ADVERSE_TAX_STATUSES = Object.freeze(new Set(["01", "03", "04", "05", "06"]));

export function validateProvider(provider = "both") {
  const normalized = String(provider ?? "both").trim().toLowerCase();
  if (!VALID_PROVIDERS.has(normalized)) {
    throw new Error(`Unsupported provider "${normalized}". Expected one of: jira, linear, both.`);
  }
  return normalized;
}

/**
 * Computes a deterministic, JQL/GraphQL-safe external label (`dos-law-key-<16-hex>`)
 * from a canonical external key.
 */
export function buildExternalLabel(externalKey) {
  const digest = crypto.createHash("sha256").update(String(externalKey), "utf8").digest("hex").slice(0, 16);
  return `dos-law-key-${digest}`;
}

/**
 * Computes a deterministic SHA-256 `Sync Hash` over substantive compliance fields ONLY.
 * Explicitly excludes volatile runtime/query dates (`asOfDate`, `syncedAt`, `deliveryId`)
 * so repeated syncs across consecutive calendar days remain idempotent.
 */
export function computeSyncHash(ticket) {
  const canonicalPayload = {
    externalKey: ticket.externalKey,
    eventType: ticket.eventType,
    category: ticket.category,
    title: ticket.title,
    priority: ticket.priority,
    canonicalUri: ticket.canonicalUri ?? null,
    docNumber: ticket.docNumber ?? null,
    isVbhnReference: Boolean(ticket.isVbhnReference),
    taxCode: ticket.taxCode ?? null,
    taxStatusCode: ticket.taxStatusCode ?? null,
    previousTaxStatusCode: ticket.previousTaxStatusCode ?? null,
    statutoryDeadline: ticket.statutoryDeadline ?? null,
    domains: [...(ticket.domains ?? [])].sort(),
    affectedEntityProfiles: [...(ticket.affectedEntityProfiles ?? [])].sort(),
    goldVerified: ticket.goldVerified ?? null,
    preliminary: ticket.preliminary ?? null,
    summary: ticket.summary ?? "",
    provenanceSummary: ticket.provenanceSummary ?? null,
    referenceUrls: (ticket.referenceUrls ?? []).map((u) => `${u.label}|${u.url}`).sort(),
  };

  return crypto.createHash("sha256").update(JSON.stringify(canonicalPayload), "utf8").digest("hex");
}

function collectReferenceUrls(event, canonicalUri) {
  const links = [];
  const seen = new Set();

  const pushIfAllowed = (label, rawUrl) => {
    const safe = sanitizeAllowedReferenceUrl(rawUrl);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      links.push({ label, url: safe });
    }
  };

  if (canonicalUri) {
    pushIfAllowed("DOS Luat Canonical Text", buildCanonicalLuatUrl(canonicalUri));
  } else {
    pushIfAllowed("DOS Luat Portal", CANONICAL_LUAT_ORIGIN);
  }

  if (event.provenance?.source_url) {
    pushIfAllowed("Verified Public Notice Portal", event.provenance.source_url);
  }

  const domains = Array.isArray(event.domains) ? event.domains : [];
  if (domains.some((d) => d === "tthc" || d === "enterprise" || d === "compliance")) {
    pushIfAllowed("National Public Service Portal (DVCQG)", CANONICAL_DVCQG_ORIGIN);
  }
  if (domains.some((d) => d === "case-law" || d === "precedent" || d === "litigation")) {
    pushIfAllowed("Supreme People's Court Precedents (Án lệ)", CANONICAL_CASE_LAW_ORIGIN);
  }

  return links;
}

function formatProvenanceSummary(provenance) {
  if (!provenance) return null;
  const parts = [
    `Notice Type: ${provenance.notice_type}`,
    `Notice Number: ${provenance.notice_number}`,
    `Issuing Authority: ${provenance.issuing_authority}`,
    `Source: ${provenance.source_name}`,
    `Notice Date: ${provenance.notice_date}`,
    `Match Confidence: ${provenance.match_confidence}`,
    `Active: ${provenance.is_active ? "true" : "false"}`,
  ];
  if (provenance.effective_from) {
    parts.push(`Effective From: ${provenance.effective_from}`);
  }
  if (provenance.effective_to) {
    parts.push(`Effective To: ${provenance.effective_to}`);
  }
  if (typeof provenance.amount_vnd === "number") {
    parts.push(`Amount (VND): ${provenance.amount_vnd}`);
  }
  parts.push(`Verbatim Status: ${provenance.status_summary_verbatim}`);
  return parts.join(" | ");
}

function handleStandardLegalEvent(event, { asOfDate }) {
  const canonicalUri = event.node_uri ?? event.doc_uri ?? null;
  const target =
    canonicalUri ??
    event.doc_number ??
    `delivery:${String(event.delivery_id).toLowerCase()}`;
  const externalKey = `law:${target}:${event.event_type}`;
  const docLabel = event.doc_number ?? canonicalUri ?? "Vietnamese Legal Document";
  const isVbhnReference = typeof canonicalUri === "string" && canonicalUri.startsWith("vn/vbhn/");

  const actionMeta = {
    "legal.document.repealed": {
      prefix: "[Repealed / Superseded]",
      priority: "High",
      defaultSummary: `Statutory document ${docLabel} has been repealed or superseded; review replacement act and update compliance procedures before effective date.`,
    },
    "legal.document.amended": {
      prefix: "[Law Amended]",
      priority: "High",
      defaultSummary: `Statutory document ${docLabel} has been amended; review operative amending act and assess impacted internal policies.`,
    },
    "legal.document.published": {
      prefix: "[Law Published]",
      priority: "Medium",
      defaultSummary: `New statutory document ${docLabel} published; evaluate applicability and statutory compliance timeline.`,
    },
    "legal.wiki.stale": {
      prefix: "[Legal Wiki Stale]",
      priority: "Low",
      defaultSummary: `Legal wiki commentary referencing ${docLabel} is stale due to upstream statutory changes; refresh internal knowledge base.`,
    },
  }[event.event_type];

  const preliminary = event.preliminary ?? true;
  const statutoryDeadline = event.effective_from ?? null;

  return {
    category: "standard_legal",
    eventType: event.event_type,
    externalKey,
    externalLabel: buildExternalLabel(externalKey),
    title: `${actionMeta.prefix} ${docLabel}${statutoryDeadline ? ` (eff. ${statutoryDeadline})` : ""}`,
    priority: actionMeta.priority,
    canonicalUri,
    docNumber: event.doc_number ?? null,
    isVbhnReference,
    taxCode: null,
    taxStatusCode: null,
    previousTaxStatusCode: null,
    statutoryDeadline,
    asOfDate,
    domains: Array.isArray(event.domains) ? [...event.domains] : [],
    affectedEntityProfiles: [],
    goldVerified: null,
    preliminary,
    summary: event.summary ?? actionMeta.defaultSummary,
    provenanceSummary: null,
    referenceUrls: collectReferenceUrls(event, canonicalUri),
  };
}

function handleObligationImpactedEvent(event, { asOfDate }) {
  const canonicalUri = event.node_uri ?? event.doc_uri ?? null;
  const target =
    canonicalUri ??
    event.doc_number ??
    `delivery:${String(event.delivery_id).toLowerCase()}`;
  const externalKey = `obligation:${target}`;
  const docLabel = event.doc_number ?? canonicalUri ?? event.domains.join(", ");
  const isVbhnReference = typeof canonicalUri === "string" && canonicalUri.startsWith("vn/vbhn/");

  const profiles = Array.isArray(event.affected_entity_profiles) ? [...event.affected_entity_profiles] : [];
  const summary =
    `Compliance obligations impacted for ${docLabel} across domains [${event.domains.join(", ")}] ` +
    `effective ${event.effective_from}. ` +
    `Affected entity profiles: ${profiles.length > 0 ? profiles.join(", ") : "unspecified"}. ` +
    `Gold verified: ${event.gold_verified ? "yes" : "no (pending verification)"}.`;

  return {
    category: "obligation_impacted",
    eventType: event.event_type,
    externalKey,
    externalLabel: buildExternalLabel(externalKey),
    title: `[Obligation Impacted] ${docLabel} — due ${event.effective_from}`,
    priority: event.gold_verified ? "Urgent" : "High",
    canonicalUri,
    docNumber: event.doc_number ?? null,
    isVbhnReference,
    taxCode: null,
    taxStatusCode: null,
    previousTaxStatusCode: null,
    statutoryDeadline: event.effective_from,
    asOfDate,
    domains: [...event.domains],
    affectedEntityProfiles: profiles,
    goldVerified: event.gold_verified,
    preliminary: null,
    summary,
    provenanceSummary: null,
    referenceUrls: collectReferenceUrls(event, canonicalUri),
  };
}

function handleBusinessRiskDetectedEvent(event, { asOfDate }) {
  const canonicalUri = event.node_uri ?? event.doc_uri ?? null;
  const noticeType = event.provenance.notice_type;
  const externalKey = `business-risk:${event.tax_code}:${noticeType}`;
  const statutoryDeadline = event.effective_from ?? event.provenance.effective_from ?? event.provenance.notice_date;

  const summary =
    event.summary ??
    `Confirmed adverse business risk signal (${noticeType}) detected for MST ${event.tax_code}. ` +
      `Review vendor invoices, tax deductions, and counterparty compliance holds immediately.`;

  return {
    category: "business_risk_detected",
    eventType: event.event_type,
    externalKey,
    externalLabel: buildExternalLabel(externalKey),
    title: `[Business Risk: ${noticeType}] MST ${event.tax_code}`,
    priority: "Urgent",
    canonicalUri,
    docNumber: event.doc_number ?? null,
    isVbhnReference: typeof canonicalUri === "string" && canonicalUri.startsWith("vn/vbhn/"),
    taxCode: event.tax_code,
    taxStatusCode: event.tax_status_code ?? null,
    previousTaxStatusCode: null,
    statutoryDeadline,
    asOfDate,
    domains: Array.isArray(event.domains) ? [...event.domains] : [],
    affectedEntityProfiles: [],
    goldVerified: null,
    preliminary: null,
    summary,
    provenanceSummary: formatProvenanceSummary(event.provenance),
    referenceUrls: collectReferenceUrls(event, canonicalUri),
  };
}

function handleBusinessStatusChangedEvent(event, { asOfDate }) {
  const canonicalUri = event.node_uri ?? event.doc_uri ?? null;
  const externalKey = `business-status:${event.tax_code}`;
  const prev = event.previous_tax_status_code ?? null;
  const curr = event.tax_status_code;
  const isAdverse = ADVERSE_TAX_STATUSES.has(curr);
  const statutoryDeadline =
    event.effective_from ?? event.provenance?.effective_from ?? event.provenance?.notice_date ?? null;

  const prevLabel = prev ? (TAX_STATUS_DESCRIPTIONS[prev] ?? prev) : "unknown";
  const currLabel = TAX_STATUS_DESCRIPTIONS[curr] ?? curr;
  const summary =
    event.summary ??
    `Taxpayer MST ${event.tax_code} transitioned from ${prevLabel} to ${currLabel}. ` +
      `Re-verify counterparty onboarding and e-invoice acceptance rules.`;

  return {
    category: "business_status_changed",
    eventType: event.event_type,
    externalKey,
    externalLabel: buildExternalLabel(externalKey),
    title: `[Business Status ${prev ?? "?"}->${curr}] MST ${event.tax_code}`,
    priority: isAdverse ? "High" : "Medium",
    canonicalUri,
    docNumber: event.doc_number ?? null,
    isVbhnReference: typeof canonicalUri === "string" && canonicalUri.startsWith("vn/vbhn/"),
    taxCode: event.tax_code,
    taxStatusCode: curr,
    previousTaxStatusCode: prev,
    statutoryDeadline,
    asOfDate,
    domains: Array.isArray(event.domains) ? [...event.domains] : [],
    affectedEntityProfiles: [],
    goldVerified: null,
    preliminary: null,
    summary,
    provenanceSummary: formatProvenanceSummary(event.provenance ?? null),
    referenceUrls: collectReferenceUrls(event, canonicalUri),
  };
}

export const CANONICAL_EVENT_HANDLERS = Object.freeze({
  standard_legal: handleStandardLegalEvent,
  obligation_impacted: handleObligationImpactedEvent,
  business_risk_detected: handleBusinessRiskDetectedEvent,
  business_status_changed: handleBusinessStatusChangedEvent,
});

/**
 * Validates and normalizes any canonical 4-branch `WebhookEvent` into a deterministic
 * compliance ticket with `externalKey`, `externalLabel`, `statutoryDeadline`, and `syncHash`.
 */
export function normalizeWebhookEventToTicket(event, { asOfDate = null, now = new Date() } = {}) {
  const validation = validateWebhookEvent(event);
  if (!validation.valid) {
    throw new Error(`Invalid WebhookEvent: ${validation.message}`);
  }

  const effectiveAsOfDate = asOfDate ? validateIsoDate(asOfDate, "asOfDate") : formatVietnamIsoDate(now);
  const handler = CANONICAL_EVENT_HANDLERS[validation.branch];
  const ticket = handler(event, { asOfDate: effectiveAsOfDate });
  ticket.syncHash = computeSyncHash(ticket);
  return ticket;
}

const externalKeyLocks = new Map();

async function withExternalKeyLock(externalKey, fn) {
  const prev = externalKeyLocks.get(externalKey) ?? Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  externalKeyLocks.set(externalKey, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (externalKeyLocks.get(externalKey) === chained) {
      externalKeyLocks.delete(externalKey);
    }
  }
}

/**
 * Dispatches a single validated canonical `WebhookEvent` to Jira Cloud, Linear, or both.
 * Serializes concurrent upserts targeting the same `externalKey` so concurrent webhook
 * deliveries never race to create duplicate Jira or Linear tickets.
 */
export async function syncWebhookEvent(
  event,
  {
    provider = "both",
    dryRun = false,
    asOfDate = null,
    now = new Date(),
    jira = {},
    linear = {},
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  const selectedProvider = validateProvider(provider);
  const ticket = normalizeWebhookEventToTicket(event, { asOfDate, now });

  return withExternalKeyLock(ticket.externalKey, async () => {
    const providerResults = [];

    if (selectedProvider === "jira" || selectedProvider === "both") {
      const jiraRes = await upsertJiraIssue(ticket, {
        baseUrl: jira.baseUrl,
        email: jira.email,
        apiToken: jira.apiToken,
        projectKey: jira.projectKey ?? "LEGAL",
        issueType: jira.issueType ?? "Task",
        dryRun,
        allowLoopback,
        timeoutMs: jira.timeoutMs,
        maxResponseBytes: jira.maxResponseBytes,
        fetchImpl,
      });
      providerResults.push(jiraRes);
    }

    if (selectedProvider === "linear" || selectedProvider === "both") {
      const linearRes = await upsertLinearIssue(ticket, {
        apiUrl: linear.apiUrl,
        apiKey: linear.apiKey,
        teamId: linear.teamId ?? "00000000-0000-4000-8000-000000000000",
        dryRun,
        allowLoopback,
        timeoutMs: linear.timeoutMs,
        maxResponseBytes: linear.maxResponseBytes,
        fetchImpl,
      });
      providerResults.push(linearRes);
    }

    return {
      deliveryId: event.delivery_id,
      eventType: event.event_type,
      category: ticket.category,
      externalKey: ticket.externalKey,
      externalLabel: ticket.externalLabel,
      statutoryDeadline: ticket.statutoryDeadline,
      syncHash: ticket.syncHash,
      asOfDate: ticket.asOfDate,
      providers: providerResults,
    };
  });
}

/**
 * Processes a batch of canonical `WebhookEvent` fixtures or payloads (used by CLI `--offline --dry-run`).
 */
export async function syncEventsBatch(
  events,
  {
    provider = "both",
    offline = false,
    dryRun = false,
    asOfDate = null,
    now = new Date(),
    jira = {},
    linear = {},
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  const list = Array.isArray(events) ? events : [events];
  const effectiveDryRun = Boolean(offline || dryRun);
  const selectedProvider = validateProvider(provider);
  const effectiveAsOfDate = asOfDate ? validateIsoDate(asOfDate, "asOfDate") : formatVietnamIsoDate(now);

  const results = [];
  const counts = {
    total: list.length,
    created: 0,
    updated: 0,
    unchanged: 0,
    dry_run: 0,
    errors: 0,
  };

  for (const event of list) {
    const itemResult = await syncWebhookEvent(event, {
      provider: selectedProvider,
      dryRun: effectiveDryRun,
      asOfDate: effectiveAsOfDate,
      now,
      jira,
      linear,
      allowLoopback,
      fetchImpl,
    });
    for (const p of itemResult.providers) {
      if (p.action in counts) {
        counts[p.action] += 1;
      }
    }
    results.push(itemResult);
  }

  return {
    mode: offline ? "offline_dry_run" : effectiveDryRun ? "dry_run" : "live",
    provider: selectedProvider,
    asOfDate: effectiveAsOfDate,
    counts,
    results,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}
