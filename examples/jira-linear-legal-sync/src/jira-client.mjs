/**
 * Zero-dependency Jira Cloud REST API v3 client with Atlassian Document Format (ADF)
 * builder, strict allowlist/SSRF guards, and idempotent label/Sync Hash upsert.
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  VBHN_SEPARATION_NOTICE,
  assertNonPlaceholderCredential,
  fetchJsonStrict,
  sanitizeAllowedReferenceUrl,
  validateJiraBaseUrl,
} from "./security.mjs";

const JIRA_PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{1,19}$/;
const JIRA_ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{1,19}-\d+$/;
const EXTERNAL_LABEL_RE = /^dos-law-key-[0-9a-f]{16}$/;
const SAFE_ISSUE_TYPE_RE = /^[^\u0000-\u001F\u007F]{1,64}$/;
const SAFE_EMAIL_RE = /^[^\s\u0000-\u001F\u007F@]+@[^\s\u0000-\u001F\u007F@]+\.[^\s\u0000-\u001F\u007F@]+$/;
const SYNC_HASH_LINE_RE = /Sync Hash:\s*([0-9a-f]{64})/i;
const STATUTORY_DEADLINE_LINE_RE = /Statutory Deadline \(Asia\/Ho_Chi_Minh\):\s*(\d{4}-\d{2}-\d{2})/i;
const POSITIVE_NUMERIC_ID_RE = /^[1-9]\d*$/;
const RECENT_CREATED_ISSUE_TTL_MS = 5 * 60 * 1000;
const MAX_RECENT_CREATED_ISSUES = 1000;

const recentlyCreatedJiraIssues = new Map();

function pruneRecentJiraIssues(nowMs) {
  for (const [key, entry] of recentlyCreatedJiraIssues.entries()) {
    if (entry.expiresAt <= nowMs) {
      recentlyCreatedJiraIssues.delete(key);
    }
  }
}

function getReconcileIssueIds(cacheKey, nowMs = Date.now()) {
  pruneRecentJiraIssues(nowMs);
  const entry = recentlyCreatedJiraIssues.get(cacheKey);
  return entry && entry.expiresAt > nowMs ? [entry.issueIdNum] : [];
}

function rememberCreatedJiraIssue(cacheKey, rawIssueId, nowMs = Date.now()) {
  const idStr = String(rawIssueId ?? "").trim();
  if (!POSITIVE_NUMERIC_ID_RE.test(idStr)) return;
  const issueIdNum = Number(idStr);
  if (!Number.isSafeInteger(issueIdNum)) return;
  pruneRecentJiraIssues(nowMs);
  if (recentlyCreatedJiraIssues.has(cacheKey)) {
    recentlyCreatedJiraIssues.delete(cacheKey);
  } else if (recentlyCreatedJiraIssues.size >= MAX_RECENT_CREATED_ISSUES) {
    const oldestKey = recentlyCreatedJiraIssues.keys().next().value;
    if (oldestKey !== undefined) {
      recentlyCreatedJiraIssues.delete(oldestKey);
    }
  }
  recentlyCreatedJiraIssues.set(cacheKey, {
    issueIdNum,
    expiresAt: nowMs + RECENT_CREATED_ISSUE_TTL_MS,
  });
}

export function validateJiraProjectKey(projectKey) {
  if (typeof projectKey !== "string" || !JIRA_PROJECT_KEY_RE.test(projectKey.trim())) {
    throw new Error('JIRA_PROJECT_KEY must match Jira project key format (e.g., "LEGAL").');
  }
  return projectKey.trim();
}

export function validateJiraIssueType(issueType = "Task") {
  if (typeof issueType !== "string" || !SAFE_ISSUE_TYPE_RE.test(issueType.trim())) {
    throw new Error("JIRA_ISSUE_TYPE must be a non-empty string without control characters (max 64 chars).");
  }
  return issueType.trim();
}

export function validateJiraEmail(email) {
  if (typeof email !== "string" || !SAFE_EMAIL_RE.test(email.trim())) {
    throw new Error("JIRA_EMAIL must be a valid Atlassian account email address.");
  }
  return email.trim();
}

export function validateExternalLabel(label) {
  if (typeof label !== "string" || !EXTERNAL_LABEL_RE.test(label)) {
    throw new Error(`Invalid external label "${String(label).slice(0, 40)}".`);
  }
  return label;
}

function adfText(text, marks = null) {
  const node = { type: "text", text: String(text) };
  if (Array.isArray(marks) && marks.length > 0) {
    node.marks = marks;
  }
  return node;
}

function adfParagraph(content) {
  return {
    type: "paragraph",
    content: Array.isArray(content) ? content : [adfText(content)],
  };
}

function adfHeading(level, text) {
  return {
    type: "heading",
    attrs: { level },
    content: [adfText(text)],
  };
}

function adfBulletItem(label, value) {
  return {
    type: "listItem",
    content: [
      adfParagraph([
        adfText(`${label}: `, [{ type: "strong" }]),
        adfText(value),
      ]),
    ],
  };
}

function adfLinkItem(label, url) {
  return {
    type: "listItem",
    content: [
      adfParagraph([
        adfText(`${label}: `, [{ type: "strong" }]),
        adfText(url, [{ type: "link", attrs: { href: url } }]),
      ]),
    ],
  };
}

function adfPanel(panelType, paragraphs) {
  return {
    type: "panel",
    attrs: { panelType },
    content: paragraphs.map((p) => (typeof p === "string" ? adfParagraph(p) : p)),
  };
}

/**
 * Builds a Jira Cloud REST API v3 Atlassian Document Format (ADF v1) description
 * containing statutory deadline, canonical URI, Sync Hash, VBHN separation notice,
 * allowlisted legal reference links, and bilingual EN/VI disclaimers.
 */
export function buildJiraAdfDescription(ticket) {
  const metadataItems = [
    adfBulletItem("External Key", ticket.externalKey),
    adfBulletItem("External Label", ticket.externalLabel),
    adfBulletItem("Sync Hash", ticket.syncHash),
    adfBulletItem("Event Type", `${ticket.eventType} (${ticket.category})`),
    adfBulletItem("Priority", ticket.priority),
    adfBulletItem(
      "Statutory Deadline (Asia/Ho_Chi_Minh)",
      ticket.statutoryDeadline ?? "Not specified — verify effective date",
    ),
  ];

  if (ticket.canonicalUri) {
    metadataItems.push(adfBulletItem("Canonical URI", ticket.canonicalUri));
  }
  if (ticket.docNumber) {
    metadataItems.push(adfBulletItem("Document Number", ticket.docNumber));
  }
  if (ticket.domains.length > 0) {
    metadataItems.push(adfBulletItem("Domains", ticket.domains.join(", ")));
  }
  if (ticket.taxCode) {
    metadataItems.push(adfBulletItem("Tax Code (MST)", ticket.taxCode));
  }
  if (ticket.previousTaxStatusCode !== null || ticket.taxStatusCode !== null) {
    const transition =
      ticket.previousTaxStatusCode !== null
        ? `${ticket.previousTaxStatusCode} -> ${ticket.taxStatusCode ?? "unknown"}`
        : String(ticket.taxStatusCode);
    metadataItems.push(adfBulletItem("Taxpayer Status", transition));
  }
  if (ticket.affectedEntityProfiles.length > 0) {
    metadataItems.push(
      adfBulletItem("Affected Entity Profiles", ticket.affectedEntityProfiles.join(", ")),
    );
  }
  if (ticket.goldVerified !== null) {
    metadataItems.push(adfBulletItem("Gold Verified", ticket.goldVerified ? "true" : "false"));
  }
  if (ticket.preliminary !== null) {
    metadataItems.push(
      adfBulletItem("Preliminary (awaiting human review)", ticket.preliminary ? "true" : "false"),
    );
  }

  const content = [
    adfHeading(2, "DOS Legal Watch Compliance Ticket"),
    {
      type: "bulletList",
      content: metadataItems,
    },
    adfHeading(3, "Compliance Summary"),
    adfParagraph(ticket.summary),
  ];

  if (ticket.provenanceSummary) {
    content.push(
      adfHeading(3, "Verified Risk Signal Provenance"),
      adfParagraph(ticket.provenanceSummary),
    );
  }

  const safeLinks = (Array.isArray(ticket.referenceUrls) ? ticket.referenceUrls : [])
    .map((entry) => ({
      label: entry.label,
      url: sanitizeAllowedReferenceUrl(entry.url),
    }))
    .filter((entry) => entry.url !== null);

  if (safeLinks.length > 0) {
    content.push(
      adfHeading(3, "Official Legal References"),
      {
        type: "bulletList",
        content: safeLinks.map((entry) => adfLinkItem(entry.label, entry.url)),
      },
    );
  }

  content.push(
    adfPanel(ticket.isVbhnReference ? "warning" : "info", [
      VBHN_SEPARATION_NOTICE.en,
      VBHN_SEPARATION_NOTICE.vi,
    ]),
    adfPanel("note", [
      `Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`,
      `Miễn trừ (VI): ${BILINGUAL_DISCLAIMER.vi}`,
    ]),
  );

  return {
    type: "doc",
    version: 1,
    content,
  };
}

function collectAdfText(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (typeof node.text === "string") {
    out.push(node.text);
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      collectAdfText(child, out);
    }
  }
  return out;
}

/**
 * Extracts the embedded 64-hex `Sync Hash` from a Jira Cloud ADF description (or plain text).
 */
export function extractSyncHashFromAdf(description) {
  if (!description) return null;
  const text =
    typeof description === "string" ? description : collectAdfText(description).join("\n");
  const match = SYNC_HASH_LINE_RE.exec(text);
  return match ? match[1].toLowerCase() : null;
}

export function extractStatutoryDeadlineFromAdf(description) {
  if (!description) return null;
  const text =
    typeof description === "string" ? description : collectAdfText(description).join("\n");
  const match = STATUTORY_DEADLINE_LINE_RE.exec(text);
  return match ? match[1] : null;
}

function buildJiraLabels(ticket, existingLabels = []) {
  const safeExisting = Array.isArray(existingLabels)
    ? existingLabels.filter((l) => typeof l === "string" && l.trim() !== "")
    : [];
  const merged = new Set([
    ...safeExisting,
    "dos-legal-watch",
    ticket.externalLabel,
    `dos-event-${ticket.category.replace(/_/g, "-")}`,
  ]);
  return Array.from(merged);
}

/**
 * Builds Jira Cloud REST API v3 issue fields payload (safe for dry-run inspection or live POST/PUT).
 */
export function buildJiraIssueFields(ticket, { projectKey, issueType = "Task", existingLabels = [] }) {
  const validProject = validateJiraProjectKey(projectKey);
  const validType = validateJiraIssueType(issueType);
  validateExternalLabel(ticket.externalLabel);

  const sanitizedSummary = String(ticket.title ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 250);

  const fields = {
    project: { key: validProject },
    issuetype: { name: validType },
    summary: sanitizedSummary,
    description: buildJiraAdfDescription(ticket),
    labels: buildJiraLabels(ticket, existingLabels),
  };

  if (ticket.statutoryDeadline) {
    fields.duedate = ticket.statutoryDeadline;
  }

  return fields;
}

/**
 * Idempotently looks up and creates or updates a Jira Cloud issue via REST API v3.
 *
 * - Lookup: `POST /rest/api/3/search/jql` scoped to `project = "<KEY>" AND labels = "<externalLabel>"`
 * - Unchanged: skips `PUT` when stored `Sync Hash` matches `ticket.syncHash`
 * - Update: `PUT /rest/api/3/issue/<issueKey>` when substantive statutory fields changed
 * - Create: `POST /rest/api/3/issue` when no matching issue exists
 */
export async function upsertJiraIssue(
  ticket,
  {
    baseUrl,
    email,
    apiToken,
    projectKey,
    issueType = "Task",
    dryRun = false,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    fetchImpl = globalThis.fetch,
  },
) {
  const validProject = validateJiraProjectKey(projectKey);
  const validType = validateJiraIssueType(issueType);
  const validLabel = validateExternalLabel(ticket.externalLabel);

  const createPayload = {
    fields: buildJiraIssueFields(ticket, {
      projectKey: validProject,
      issueType: validType,
    }),
  };

  if (dryRun) {
    return {
      provider: "jira",
      action: "dry_run",
      externalKey: ticket.externalKey,
      externalLabel: validLabel,
      syncHash: ticket.syncHash,
      payload: createPayload,
    };
  }

  const normalizedBaseUrl = validateJiraBaseUrl(baseUrl, { allowLoopback });
  const validEmail = validateJiraEmail(email);
  const validToken = assertNonPlaceholderCredential(apiToken, "JIRA_API_TOKEN");

  const basicEncoded = Buffer.from(`${validEmail}:${validToken}`, "utf8").toString("base64");
  const authHeader = `Basic ${basicEncoded}`;
  const secretsToRedact = [validToken, basicEncoded, authHeader];

  // Safe JQL: projectKey matches /^[A-Z][A-Z0-9_]{1,19}$/ and validLabel matches /^dos-law-key-[0-9a-f]{16}$/
  const jql = `project = "${validProject}" AND labels = "${validLabel}" ORDER BY updated DESC`;
  const reconcileCacheKey = `${normalizedBaseUrl}|${validProject}|${validLabel}`;
  const reconcileIssues = getReconcileIssueIds(reconcileCacheKey);

  const searchRes = await fetchJsonStrict(`${normalizedBaseUrl}/search/jql`, {
    method: "POST",
    headers: { Authorization: authHeader },
    body: {
      jql,
      maxResults: 2,
      fields: ["summary", "description", "labels", "duedate"],
      ...(reconcileIssues.length > 0 ? { reconcileIssues } : {}),
    },
    timeoutMs,
    maxResponseBytes,
    secretsToRedact,
    fetchImpl,
  });

  const issues = Array.isArray(searchRes?.issues) ? searchRes.issues : [];
  const existing = issues[0] ?? null;

  if (existing) {
    const issueKey = String(existing.key ?? "");
    if (!JIRA_ISSUE_KEY_RE.test(issueKey)) {
      throw new Error(`Jira search returned invalid issue key "${issueKey.slice(0, 40)}".`);
    }

    const existingHash = extractSyncHashFromAdf(existing.fields?.description);
    if (existingHash === ticket.syncHash) {
      return {
        provider: "jira",
        action: "unchanged",
        issueKey,
        issueId: existing.id ?? null,
        externalKey: ticket.externalKey,
        externalLabel: validLabel,
        syncHash: ticket.syncHash,
      };
    }

    const updateFields = buildJiraIssueFields(ticket, {
      projectKey: validProject,
      issueType: validType,
      existingLabels: existing.fields?.labels,
    });
    // Explicitly clear stale sync-managed statutory deadline when removed, without clobbering manual due dates
    if (!ticket.statutoryDeadline && existing.fields?.duedate) {
      const previousStatutoryDeadline = extractStatutoryDeadlineFromAdf(existing.fields?.description);
      if (previousStatutoryDeadline === existing.fields.duedate) {
        updateFields.duedate = null;
      }
    }
    // Jira PUT /issue/:key updates editable fields without re-sending immutable project/issuetype
    delete updateFields.project;
    delete updateFields.issuetype;

    await fetchJsonStrict(`${normalizedBaseUrl}/issue/${encodeURIComponent(issueKey)}`, {
      method: "PUT",
      headers: { Authorization: authHeader },
      body: { fields: updateFields },
      timeoutMs,
      maxResponseBytes,
      secretsToRedact,
      fetchImpl,
    });

    return {
      provider: "jira",
      action: "updated",
      issueKey,
      issueId: existing.id ?? null,
      externalKey: ticket.externalKey,
      externalLabel: validLabel,
      syncHash: ticket.syncHash,
    };
  }

  const created = await fetchJsonStrict(`${normalizedBaseUrl}/issue`, {
    method: "POST",
    headers: { Authorization: authHeader },
    body: createPayload,
    timeoutMs,
    maxResponseBytes,
    secretsToRedact,
    fetchImpl,
  });

  rememberCreatedJiraIssue(reconcileCacheKey, created?.id);

  return {
    provider: "jira",
    action: "created",
    issueKey: created?.key ?? null,
    issueId: created?.id ?? null,
    externalKey: ticket.externalKey,
    externalLabel: validLabel,
    syncHash: ticket.syncHash,
  };
}
