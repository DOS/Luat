/**
 * Zero-dependency Linear GraphQL API client using strictly parameterized GraphQL
 * variables (zero GraphQL string interpolation injection), allowlist/SSRF guards,
 * and idempotent issue lookup & upsert with stable Sync Hash.
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_LINEAR_API_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  VBHN_SEPARATION_NOTICE,
  assertNonPlaceholderCredential,
  fetchJsonStrict,
  isValidUuid,
  redactSecrets,
  sanitizeAllowedReferenceUrl,
  validateLinearApiUrl,
} from "./security.mjs";

const EXTERNAL_LABEL_RE = /^dos-law-key-[0-9a-f]{16}$/;
const LINEAR_ISSUE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const SYNC_HASH_MD_RE = /Sync Hash:\*{0,2}\s*`?([0-9a-f]{64})`?/i;
const STATUTORY_DEADLINE_MD_RE = /Statutory Deadline \(Asia\/Ho_Chi_Minh\):\*{0,2}\s*(\d{4}-\d{2}-\d{2})/i;
const MAX_LINEAR_SEARCH_PAGES = 10;

export const FIND_ISSUE_BY_EXTERNAL_MARKER_QUERY = `
query FindLegalComplianceIssue($teamId: ID!, $marker: String!, $after: String) {
  issues(
    first: 25
    after: $after
    filter: {
      team: { id: { eq: $teamId } }
      description: { contains: $marker }
    }
  ) {
    nodes {
      id
      identifier
      title
      description
      dueDate
      priority
      url
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
`.trim();

export const CREATE_ISSUE_MUTATION = `
mutation CreateLegalComplianceIssue($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue {
      id
      identifier
      url
    }
  }
}
`.trim();

export const UPDATE_ISSUE_MUTATION = `
mutation UpdateLegalComplianceIssue($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) {
    success
    issue {
      id
      identifier
      url
    }
  }
}
`.trim();

export function validateLinearTeamId(teamId) {
  const trimmed = typeof teamId === "string" ? teamId.trim() : teamId;
  if (!isValidUuid(trimmed)) {
    throw new Error("LINEAR_TEAM_ID must be a valid Linear team UUID.");
  }
  return trimmed;
}

export function mapPriorityToLinear(priority) {
  switch (priority) {
    case "Urgent":
    case "Highest":
      return 1;
    case "High":
      return 2;
    case "Medium":
      return 3;
    case "Low":
      return 4;
    default:
      return 0;
  }
}

/**
 * Builds a Markdown description for Linear containing External Label, Sync Hash,
 * statutory deadline, canonical URI, VBHN separation notice, allowlisted links,
 * and bilingual EN/VI disclaimers.
 */
export function buildLinearDescription(ticket) {
  const lines = [
    "## DOS Legal Watch Compliance Ticket",
    "",
    `- **External Key:** \`${ticket.externalKey}\``,
    `- **External Label:** \`${ticket.externalLabel}\``,
    `- **Sync Hash:** \`${ticket.syncHash}\``,
    `- **Event Type:** \`${ticket.eventType}\` (${ticket.category})`,
    `- **Priority:** ${ticket.priority}`,
    `- **Statutory Deadline (Asia/Ho_Chi_Minh):** ${ticket.statutoryDeadline ?? "Not specified — verify effective date"}`,
  ];

  if (ticket.canonicalUri) {
    lines.push(`- **Canonical URI:** \`${ticket.canonicalUri}\``);
  }
  if (ticket.docNumber) {
    lines.push(`- **Document Number:** ${ticket.docNumber}`);
  }
  if (ticket.domains.length > 0) {
    lines.push(`- **Domains:** ${ticket.domains.join(", ")}`);
  }
  if (ticket.taxCode) {
    lines.push(`- **Tax Code (MST):** \`${ticket.taxCode}\``);
  }
  if (ticket.previousTaxStatusCode !== null || ticket.taxStatusCode !== null) {
    const transition =
      ticket.previousTaxStatusCode !== null
        ? `${ticket.previousTaxStatusCode} -> ${ticket.taxStatusCode ?? "unknown"}`
        : String(ticket.taxStatusCode);
    lines.push(`- **Taxpayer Status:** \`${transition}\``);
  }
  if (ticket.affectedEntityProfiles.length > 0) {
    lines.push(`- **Affected Entity Profiles:** ${ticket.affectedEntityProfiles.join(", ")}`);
  }
  if (ticket.goldVerified !== null) {
    lines.push(`- **Gold Verified:** ${ticket.goldVerified ? "true" : "false"}`);
  }
  if (ticket.preliminary !== null) {
    lines.push(`- **Preliminary:** ${ticket.preliminary ? "true" : "false"}`);
  }

  lines.push("", "### Compliance Summary", "", ticket.summary);

  if (ticket.provenanceSummary) {
    lines.push("", "### Verified Risk Signal Provenance", "", ticket.provenanceSummary);
  }

  const safeLinks = (Array.isArray(ticket.referenceUrls) ? ticket.referenceUrls : [])
    .map((entry) => ({
      label: entry.label,
      url: sanitizeAllowedReferenceUrl(entry.url),
    }))
    .filter((entry) => entry.url !== null);

  if (safeLinks.length > 0) {
    lines.push("", "### Official Legal References", "");
    for (const entry of safeLinks) {
      const safeHref = entry.url.replace(/\(/g, "%28").replace(/\)/g, "%29");
      lines.push(`- **${entry.label}:** [${entry.url}](${safeHref})`);
    }
  }

  lines.push(
    "",
    "### VBHN Separation Notice",
    "",
    `> ${VBHN_SEPARATION_NOTICE.en}`,
    ">",
    `> ${VBHN_SEPARATION_NOTICE.vi}`,
    "",
    "---",
    "",
    `**Disclaimer (EN):** ${BILINGUAL_DISCLAIMER.en}`,
    "",
    `**Miễn trừ (VI):** ${BILINGUAL_DISCLAIMER.vi}`,
  );

  return lines.join("\n");
}

export function extractSyncHashFromMarkdown(description) {
  if (typeof description !== "string") return null;
  const match = SYNC_HASH_MD_RE.exec(description);
  return match ? match[1].toLowerCase() : null;
}

export function extractStatutoryDeadlineFromMarkdown(description) {
  if (typeof description !== "string") return null;
  const match = STATUTORY_DEADLINE_MD_RE.exec(description);
  return match ? match[1] : null;
}

function hasExactExternalMarker(description, externalLabel) {
  if (typeof description !== "string" || !EXTERNAL_LABEL_RE.test(externalLabel)) {
    return false;
  }
  const bulletMarkerRe = new RegExp(
    `^\\s*[-*+]\\s+\\*\\*External Label:\\*\\*\\s*\`?${externalLabel}\`?\\s*$`,
  );
  const htmlMarkerRe = new RegExp(`^\\s*<!--\\s*${externalLabel}\\s*-->\\s*$`);
  return description
    .split(/\r?\n/)
    .some((line) => bulletMarkerRe.test(line) || htmlMarkerRe.test(line));
}

export function buildLinearCreateInput(ticket, { teamId }) {
  const validTeamId = validateLinearTeamId(teamId);
  if (!EXTERNAL_LABEL_RE.test(ticket.externalLabel)) {
    throw new Error(`Invalid external label "${String(ticket.externalLabel).slice(0, 40)}".`);
  }
  const input = {
    teamId: validTeamId,
    title: ticket.title.slice(0, 250),
    description: buildLinearDescription(ticket),
    priority: mapPriorityToLinear(ticket.priority),
  };
  if (ticket.statutoryDeadline) {
    input.dueDate = ticket.statutoryDeadline;
  }
  return input;
}

async function executeLinearGraphql({
  apiUrl,
  apiKey,
  query,
  variables,
  timeoutMs,
  maxResponseBytes,
  fetchImpl,
}) {
  const secretsToRedact = [apiKey];
  const res = await fetchJsonStrict(apiUrl, {
    method: "POST",
    headers: {
      Authorization: apiKey,
    },
    body: { query, variables },
    timeoutMs,
    maxResponseBytes,
    secretsToRedact,
    fetchImpl,
  });

  if (Array.isArray(res?.errors) && res.errors.length > 0) {
    const messages = res.errors.map((e) => e?.message || "GraphQL error").join("; ");
    const err = new Error(redactSecrets(`Linear GraphQL error: ${messages}`, secretsToRedact));
    err.code = "LINEAR_GRAPHQL_ERROR";
    throw err;
  }

  return res?.data ?? {};
}

/**
 * Idempotently looks up and creates or updates a Linear issue via parameterized GraphQL variables.
 */
export async function upsertLinearIssue(
  ticket,
  {
    apiUrl = DEFAULT_LINEAR_API_URL,
    apiKey,
    teamId,
    dryRun = false,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    fetchImpl = globalThis.fetch,
  },
) {
  const validTeamId = validateLinearTeamId(teamId);
  if (!EXTERNAL_LABEL_RE.test(ticket.externalLabel)) {
    throw new Error(`Invalid external label "${String(ticket.externalLabel).slice(0, 40)}".`);
  }

  const createInput = buildLinearCreateInput(ticket, { teamId: validTeamId });

  if (dryRun) {
    return {
      provider: "linear",
      action: "dry_run",
      externalKey: ticket.externalKey,
      externalLabel: ticket.externalLabel,
      syncHash: ticket.syncHash,
      payload: {
        query: CREATE_ISSUE_MUTATION,
        variables: { input: createInput },
      },
    };
  }

  const normalizedUrl = validateLinearApiUrl(apiUrl, { allowLoopback });
  const validApiKey = assertNonPlaceholderCredential(apiKey, "LINEAR_API_KEY");

  let existing = null;
  let after = null;
  for (let page = 0; page < MAX_LINEAR_SEARCH_PAGES; page += 1) {
    const searchData = await executeLinearGraphql({
      apiUrl: normalizedUrl,
      apiKey: validApiKey,
      query: FIND_ISSUE_BY_EXTERNAL_MARKER_QUERY,
      variables: {
        teamId: validTeamId,
        marker: ticket.externalLabel,
        after,
      },
      timeoutMs,
      maxResponseBytes,
      fetchImpl,
    });

    const nodes = Array.isArray(searchData?.issues?.nodes) ? searchData.issues.nodes : [];
    existing = nodes.find((node) => hasExactExternalMarker(node?.description, ticket.externalLabel)) ?? null;
    if (existing) break;

    const pageInfo = searchData?.issues?.pageInfo;
    if (!pageInfo?.hasNextPage || !pageInfo?.endCursor) break;
    after = pageInfo.endCursor;
  }

  if (existing) {
    const issueId = String(existing.id ?? "");
    if (!LINEAR_ISSUE_ID_RE.test(issueId)) {
      throw new Error(`Linear search returned invalid issue id "${issueId.slice(0, 40)}".`);
    }

    const existingHash = extractSyncHashFromMarkdown(existing.description);
    if (existingHash === ticket.syncHash) {
      return {
        provider: "linear",
        action: "unchanged",
        issueId,
        identifier: existing.identifier ?? null,
        url: existing.url ?? null,
        externalKey: ticket.externalKey,
        externalLabel: ticket.externalLabel,
        syncHash: ticket.syncHash,
      };
    }

    const previousStatutoryDeadline = extractStatutoryDeadlineFromMarkdown(existing.description);
    const shouldClearDueDate =
      !createInput.dueDate &&
      Boolean(existing.dueDate) &&
      previousStatutoryDeadline === existing.dueDate;

    const updateInput = {
      title: createInput.title,
      description: createInput.description,
      priority: createInput.priority,
      ...(createInput.dueDate
        ? { dueDate: createInput.dueDate }
        : shouldClearDueDate
          ? { dueDate: null }
          : {}),
    };

    const updateData = await executeLinearGraphql({
      apiUrl: normalizedUrl,
      apiKey: validApiKey,
      query: UPDATE_ISSUE_MUTATION,
      variables: {
        id: issueId,
        input: updateInput,
      },
      timeoutMs,
      maxResponseBytes,
      fetchImpl,
    });

    const updated = updateData?.issueUpdate;
    if (!updated?.success) {
      throw new Error("Linear issueUpdate mutation reported success=false.");
    }

    return {
      provider: "linear",
      action: "updated",
      issueId: updated.issue?.id ?? issueId,
      identifier: updated.issue?.identifier ?? existing.identifier ?? null,
      url: updated.issue?.url ?? existing.url ?? null,
      externalKey: ticket.externalKey,
      externalLabel: ticket.externalLabel,
      syncHash: ticket.syncHash,
    };
  }

  const createData = await executeLinearGraphql({
    apiUrl: normalizedUrl,
    apiKey: validApiKey,
    query: CREATE_ISSUE_MUTATION,
    variables: { input: createInput },
    timeoutMs,
    maxResponseBytes,
    fetchImpl,
  });

  const created = createData?.issueCreate;
  if (!created?.success) {
    throw new Error("Linear issueCreate mutation reported success=false.");
  }

  return {
    provider: "linear",
    action: "created",
    issueId: created.issue?.id ?? null,
    identifier: created.issue?.identifier ?? null,
    url: created.issue?.url ?? null,
    externalKey: ticket.externalKey,
    externalLabel: ticket.externalLabel,
    syncHash: ticket.syncHash,
  };
}
