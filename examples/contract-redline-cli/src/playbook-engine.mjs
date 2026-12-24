/**
 * Zero-dependency, ReDoS-safe Corporate Legal Playbook evaluation & Vietnamese legal
 * citation extraction engine for `examples/contract-redline-cli`.
 *
 * Uses strictly linear-time phrase & clause-group matching (zero backtracking regexes
 * on user-supplied patterns) with accurate 1-based line tracking for Markdown, JSON,
 * and SARIF 2.1.0 redline reports.
 *
 * @license Apache-2.0
 */

import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  BILINGUAL_DISCLAIMER,
  isConsolidatedVbhn,
  partitionOperativeAndVbhn,
  resolveSafeWorkspacePath,
  validateCanonicalUriSyntax,
} from "./security.mjs";

export const DEFAULT_PLAYBOOK_PATH = fileURLToPath(
  new URL("../playbooks/vn-corporate-playbook.json", import.meta.url)
);

export const SEVERITY_RANK = Object.freeze({
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
});

const VALID_SEVERITIES = new Set(["critical", "high", "medium", "low"]);
const VALID_MODES = new Set(["risk_pattern", "missing_safeguard"]);
const MAX_PLAYBOOK_BYTES = 2 * 1024 * 1024; // 2 MiB

// Linear-time prefix-free Vietnamese statutory document number matcher (zero ReDoS backtracking)
const STATUTORY_NUMBER_RE =
  /(?<!\d)(\d{1,4}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,40}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2})|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![\p{L}\p{N}-])/giu;

const PRECEDING_ARTICLE_RE = /([ĐđDd]i[eề]u\s+\d+[a-z]?)(?![\p{L}\p{N}])/giu;
const CANONICAL_URI_RE =
  /\b(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/gi;

const PERCENT_TOKEN_RE = /(?<!\d)(\d{1,5}(?:[.,]\d{1,2})?)\s*%/g;

function isWordChar(ch) {
  return ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
}

function normalizeForMatch(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[\u00AD\u001F]/g, "")
    .replace(/[\u2010\u2011\u2012\u2212\u001E]/g, "-")
    .replace(/\u00D0/g, "Đ")
    .replace(/\u00F0/g, "đ")
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * Linear-time word-boundary substring match (100% ReDoS-safe).
 *
 * @param {string} haystackNormalized
 * @param {string} phrase
 * @returns {number} index or -1
 */
export function findWordBoundedPhrase(haystackNormalized, phrase) {
  const needle = normalizeForMatch(phrase).trim();
  if (!needle) return -1;
  let fromIndex = 0;
  while (fromIndex <= haystackNormalized.length - needle.length) {
    const idx = haystackNormalized.indexOf(needle, fromIndex);
    if (idx === -1) return -1;
    const before = idx > 0 ? haystackNormalized[idx - 1] : undefined;
    const after =
      idx + needle.length < haystackNormalized.length
        ? haystackNormalized[idx + needle.length]
        : undefined;
    const startOk = !isWordChar(needle[0]) || !isWordChar(before);
    const endOk = !isWordChar(needle[needle.length - 1]) || !isWordChar(after);
    if (startOk && endOk) {
      return idx;
    }
    fromIndex = idx + 1;
  }
  return -1;
}

/**
 * Validates a Corporate Legal Playbook JSON object.
 *
 * @param {unknown} playbook
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePlaybook(playbook) {
  const errors = [];
  if (!playbook || typeof playbook !== "object" || Array.isArray(playbook)) {
    return { valid: false, errors: ["Playbook must be a JSON object"] };
  }
  if (typeof playbook.id !== "string" || !playbook.id.trim()) {
    errors.push("Playbook missing non-empty string 'id'");
  }
  if (typeof playbook.version !== "string" || !playbook.version.trim()) {
    errors.push("Playbook missing non-empty string 'version'");
  }
  if (!Array.isArray(playbook.categories) || playbook.categories.length === 0) {
    errors.push("Playbook must define a non-empty 'categories' array");
  }
  if (!Array.isArray(playbook.rules) || playbook.rules.length === 0) {
    errors.push("Playbook must define a non-empty 'rules' array");
  }

  const categorySet = new Set(Array.isArray(playbook.categories) ? playbook.categories : []);
  const seenIds = new Set();

  for (const [idx, rule] of (Array.isArray(playbook.rules) ? playbook.rules : []).entries()) {
    const prefix = `rules[${idx}]`;
    if (!rule || typeof rule !== "object") {
      errors.push(`${prefix} must be an object`);
      continue;
    }
    if (typeof rule.id !== "string" || !rule.id.trim()) {
      errors.push(`${prefix} missing non-empty string 'id'`);
    } else if (seenIds.has(rule.id)) {
      errors.push(`${prefix} duplicate rule id "${rule.id}"`);
    } else {
      seenIds.add(rule.id);
    }
    if (!categorySet.has(rule.category)) {
      errors.push(`${prefix} category "${rule.category}" not in playbook.categories`);
    }
    if (!VALID_SEVERITIES.has(rule.severity)) {
      errors.push(`${prefix} invalid severity "${rule.severity}"`);
    }
    if (!VALID_MODES.has(rule.mode)) {
      errors.push(`${prefix} invalid mode "${rule.mode}"`);
    }
    if (!rule.title?.en || !rule.title?.vi) {
      errors.push(`${prefix} must define bilingual title.en and title.vi`);
    }
    if (!rule.match || typeof rule.match !== "object") {
      errors.push(`${prefix} missing match configuration`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Loads either the bundled default Corporate Legal Playbook or a workspace-validated custom playbook.
 *
 * @param {{ customPlaybookPath?: string | null, workspaceRoot?: string | null }} [options]
 */
export function loadPlaybook({ customPlaybookPath = null, workspaceRoot = null } = {}) {
  let absPath = DEFAULT_PLAYBOOK_PATH;
  if (customPlaybookPath) {
    if (!workspaceRoot) {
      throw new Error("workspaceRoot is required when loading a custom playbook path");
    }
    const resolved = resolveSafeWorkspacePath(workspaceRoot, customPlaybookPath, {
      mustExist: true,
    });
    absPath = resolved.absPath;
  }
  const st = statSync(absPath);
  if (!st.isFile()) {
    throw new Error(`Playbook path is not a regular file: "${absPath}"`);
  }
  if (st.size > MAX_PLAYBOOK_BYTES) {
    throw new Error(
      `Playbook file size (${st.size} bytes) exceeds maximum allowed (${MAX_PLAYBOOK_BYTES} bytes)`
    );
  }
  const parsed = JSON.parse(readFileSync(absPath, "utf8"));
  const validation = validatePlaybook(parsed);
  if (!validation.valid) {
    throw new Error(`Invalid playbook (${absPath}): ${validation.errors.join("; ")}`);
  }
  return parsed;
}

function matchClauseAllGroups(normalizedLine, groups) {
  if (!Array.isArray(groups) || groups.length === 0) return null;
  const matched = [];
  for (const group of groups) {
    if (!Array.isArray(group) || group.length === 0) return null;
    let hit = null;
    for (const phrase of group) {
      if (findWordBoundedPhrase(normalizedLine, phrase) !== -1) {
        hit = phrase;
        break;
      }
    }
    if (!hit) return null;
    matched.push(hit);
  }
  return matched;
}

function checkNumericPercentAbove(normalizedLine, cfg) {
  if (!cfg || typeof cfg !== "object") return null;
  const threshold = Number(cfg.threshold);
  if (!Number.isFinite(threshold)) return null;
  const contextPhrases = Array.isArray(cfg.context_any_phrases) ? cfg.context_any_phrases : [];
  let contextHit = null;
  for (const phrase of contextPhrases) {
    if (findWordBoundedPhrase(normalizedLine, phrase) !== -1) {
      contextHit = phrase;
      break;
    }
  }
  if (!contextHit) return null;

  PERCENT_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = PERCENT_TOKEN_RE.exec(normalizedLine)) !== null) {
    const val = Number(m[1].replace(",", "."));
    if (Number.isFinite(val) && val > threshold) {
      return `${contextHit} (${m[0].trim()} > ${threshold}%)`;
    }
  }
  return null;
}

function hasAnyPhraseInText(normalizedText, phrases) {
  if (!Array.isArray(phrases) || phrases.length === 0) return null;
  for (const p of phrases) {
    if (findWordBoundedPhrase(normalizedText, p) !== -1) {
      return p;
    }
  }
  return null;
}

function hasClauseSafeguardInLines(normalizedLines, unlessGroups) {
  if (!Array.isArray(unlessGroups) || unlessGroups.length === 0) return false;
  for (const line of normalizedLines) {
    if (matchClauseAllGroups(line, unlessGroups)) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates a contract's lines against the Corporate Legal Playbook deterministically.
 *
 * @param {string | string[]} input
 * @param {object} playbook
 * @param {{ categories?: string[] | null }} [options]
 */
export function evaluatePlaybook(input, playbook, { categories = null } = {}) {
  const validation = validatePlaybook(playbook);
  if (!validation.valid) {
    throw new Error(`Invalid playbook: ${validation.errors.join("; ")}`);
  }

  const lines = Array.isArray(input)
    ? input.map((l) => String(l ?? ""))
    : String(input ?? "").replace(/\r\n?/g, "\n").split("\n");
  const normalizedLines = lines.map((l) => normalizeForMatch(l));
  const fullNormalized = normalizedLines.join(" ");

  let categoryFilter = null;
  if (Array.isArray(categories) && categories.length > 0) {
    const allowed = new Set(playbook.categories);
    const cleaned = categories.map((c) => String(c).trim()).filter(Boolean);
    const unknown = cleaned.filter((c) => !allowed.has(c));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown playbook category: ${unknown.join(", ")} (valid: ${playbook.categories.join(", ")})`
      );
    }
    categoryFilter = new Set(cleaned);
  }

  const activeRules = playbook.rules.filter(
    (rule) => !categoryFilter || categoryFilter.has(rule.category)
  );

  const findings = [];
  const passedRuleIds = [];

  for (const rule of activeRules) {
    const m = rule.match;

    if (Array.isArray(m.all_phrases) && m.all_phrases.length > 0) {
      const allPresent = m.all_phrases.every(
        (p) => findWordBoundedPhrase(fullNormalized, p) !== -1
      );
      if (!allPresent) continue;
    }

    // Find first matching line & trigger detail
    let triggerLine = -1;
    let triggerEvidence = null;
    let triggerExcerpt = "";
    let inlineSafeguarded = false;

    for (let i = 0; i < normalizedLines.length; i += 1) {
      const normLine = normalizedLines[i];
      if (!normLine.trim()) continue;

      const numericHit = checkNumericPercentAbove(normLine, m.numeric_percent_above);
      if (numericHit) {
        if (hasAnyPhraseInText(normLine, m.unless_any_phrases)) {
          inlineSafeguarded = true;
          continue;
        }
        triggerLine = i + 1;
        triggerEvidence = numericHit;
        triggerExcerpt = lines[i].trim().slice(0, 240);
        break;
      }

      const phraseHit = hasAnyPhraseInText(normLine, m.any_phrases);
      if (phraseHit) {
        if (rule.mode === "risk_pattern" && hasAnyPhraseInText(normLine, m.unless_any_phrases)) {
          inlineSafeguarded = true;
          continue;
        }
        triggerLine = i + 1;
        triggerEvidence = phraseHit;
        triggerExcerpt = lines[i].trim().slice(0, 240);
        break;
      }

      const groupHit = matchClauseAllGroups(normLine, m.trigger_clause_all_groups);
      if (groupHit) {
        if (rule.mode === "risk_pattern" && hasAnyPhraseInText(normLine, m.unless_any_phrases)) {
          inlineSafeguarded = true;
          continue;
        }
        triggerLine = i + 1;
        triggerEvidence = groupHit.join(" + ");
        triggerExcerpt = lines[i].trim().slice(0, 240);
        break;
      }
    }

    if (triggerLine === -1) {
      if (inlineSafeguarded) {
        passedRuleIds.push(rule.id);
      }
      continue;
    }

    // Document-wide safeguard suppression applies ONLY to missing_safeguard rules.
    // risk_pattern rules are evaluated clause/line-locally so an unrelated clause never masks an active trap.
    if (rule.mode === "missing_safeguard") {
      const docSafeguardPhrase = hasAnyPhraseInText(fullNormalized, m.unless_any_phrases);
      const docSafeguardGroups = hasClauseSafeguardInLines(
        normalizedLines,
        m.unless_clause_all_groups
      );
      if (docSafeguardPhrase || docSafeguardGroups) {
        passedRuleIds.push(rule.id);
        continue;
      }
    }

    findings.push({
      source: "playbook",
      ruleId: rule.id,
      category: rule.category,
      severity: rule.severity,
      mode: rule.mode,
      line: triggerLine,
      matchedSignal: triggerEvidence,
      excerpt: triggerExcerpt,
      title: rule.title,
      riskSummary: rule.risk_summary,
      redlineSuggestion: rule.redline_suggestion,
      checklist: rule.checklist,
      statutoryRefs: rule.statutory_refs || [],
    });
  }

  const counts = {
    totalRulesEvaluated: activeRules.length,
    matchedCount: findings.length,
    passedCount: passedRuleIds.length,
    critical: findings.filter((f) => f.severity === "critical").length,
    high: findings.filter((f) => f.severity === "high").length,
    medium: findings.filter((f) => f.severity === "medium").length,
    low: findings.filter((f) => f.severity === "low").length,
  };

  return {
    playbookId: playbook.id,
    playbookVersion: playbook.version,
    playbookName: playbook.name,
    counts,
    findings,
    passedRuleIds,
    disclaimer: playbook.disclaimers || BILINGUAL_DISCLAIMER,
  };
}

/**
 * Extracts Vietnamese statutory document numbers (`01/2021/NĐ-CP`, `36/2005/QH11`, `11/VBHN-VPQH`, ...)
 * and Canonical ELI/AKN URIs (`vn/nd/2021/01-nd-cp`, `vn/vbhn/...`) with 1-based line numbers
 * and separates operative primary citations from VBHN consolidated editorial references.
 *
 * @param {string | string[]} input
 */
export function extractLegalCitations(input) {
  const lines = Array.isArray(input)
    ? input.map((l) => String(l ?? ""))
    : String(input ?? "").replace(/\r\n?/g, "\n").split("\n");

  const citations = [];
  const seenKeys = new Set();

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const rawLine = lines[i]
      .normalize("NFC")
      .replace(/[\u00AD\u001F]/g, "")
      .replace(/[\u2010\u2011\u2012\u2212\u001E]/g, "-")
      .replace(/\u00D0/g, "Đ")
      .replace(/\u00F0/g, "đ");

    // 1. Canonical ELI/AKN URIs (vn/{doc_type}/{year}/{slug}(/...))
    CANONICAL_URI_RE.lastIndex = 0;
    let uriMatch;
    while ((uriMatch = CANONICAL_URI_RE.exec(rawLine)) !== null) {
      const candidate = uriMatch[1].toLowerCase();
      const syntaxError = validateCanonicalUriSyntax(candidate);
      const dedupeKey = `uri:${candidate}:${lineNum}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      const isVbhn = isConsolidatedVbhn(candidate);
      citations.push({
        kind: "canonical_uri",
        raw: uriMatch[1],
        canonicalUri: candidate,
        citedDocNumber: null,
        citedArticle: null,
        claimText: rawLine.trim().slice(0, 400),
        line: lineNum,
        isVbhn,
        invalidSyntax: Boolean(syntaxError),
        syntaxError: syntaxError || null,
      });
    }

    // 2. Statutory document numbers (linear-time scan + bounded 120-char lookbehind for Điều X)
    STATUTORY_NUMBER_RE.lastIndex = 0;
    let docMatch;
    while ((docMatch = STATUTORY_NUMBER_RE.exec(rawLine)) !== null) {
      const citedDocNumber = docMatch[1]
        .trim()
        .toUpperCase()
        .replace(/\/ND-CP$/, "/NĐ-CP")
        .replace(/\/QD-/, "/QĐ-");
      const lookbehindStart = Math.max(0, docMatch.index - 120);
      const rawLookbehind = rawLine.slice(lookbehindStart, docMatch.index);
      // Bound lookbehind to the current sentence/clause so an article from a prior clause does not bleed over
      const clauseBoundaryIdx = Math.max(
        rawLookbehind.lastIndexOf(";"),
        rawLookbehind.lastIndexOf(". ")
      );
      const prefix =
        clauseBoundaryIdx >= 0 ? rawLookbehind.slice(clauseBoundaryIdx + 1) : rawLookbehind;
      const articleMatches = Array.from(prefix.matchAll(PRECEDING_ARTICLE_RE));
      const citedArticle = articleMatches.length > 0 ? articleMatches.at(-1)[1].trim() : null;
      const dedupeKey = `doc:${citedDocNumber}:${citedArticle || ""}:${lineNum}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      const isVbhn = isConsolidatedVbhn(citedDocNumber) || isConsolidatedVbhn(prefix);
      citations.push({
        kind: "statute_number",
        raw: citedArticle ? `${citedArticle} ${citedDocNumber}` : citedDocNumber,
        canonicalUri: null,
        citedDocNumber,
        citedArticle,
        claimText: rawLine.trim().slice(0, 400),
        line: lineNum,
        isVbhn,
        invalidSyntax: false,
        syntaxError: null,
      });
    }
  }

  const partitioned = partitionOperativeAndVbhn(citations);
  return {
    all: citations,
    operative: partitioned.operative,
    consolidatedVbhn: partitioned.consolidatedVbhn,
  };
}
