/**
 * Zero-dependency VS Code Extension entrypoint for DOS.AI Vietnamese Law & Precedents.
 *
 * Supports dependency injection via `activate(context, vscodeApi)` so the full extension
 * (commands, HoverProvider, DiagnosticCollection, SecretStorage) can be verified 100% offline.
 */

import {
  DEFAULT_BASE_URL,
  createDosLawClient,
  extractCanonicalUris,
  isConsolidatedLegalDocRef,
  isValidPrecedentSourceUrl,
  partitionEvidencePack,
  redactSecrets,
  todayIsoDate,
  validateBaseUrl,
  validateCanonicalUri,
} from "./client.mjs";

export const API_KEY_SECRET_KEY = "dosLaw.apiKey";
export const DIAGNOSTIC_SOURCE = "dos-law";
export const SUPPORTED_LANGUAGES = ["markdown", "plaintext"];

const MAX_HOVER_CACHE_ENTRIES = 128;
const DOC_NUMBER_RE = /\b\d{1,4}\/\d{4}\/[A-ZĐ0-9-]+\b/u;
const ARTICLE_RE = /(?:Điều|Article)\s+(\d+[a-z]?)/iu;

/**
 * Extracts a Vietnamese legal document number (e.g. `123/2020/NĐ-CP`) from free text.
 */
export function extractDocNumberFromText(text) {
  if (typeof text !== "string") return null;
  const match = DOC_NUMBER_RE.exec(text);
  return match ? match[0] : null;
}

/**
 * Extracts an article reference (e.g. `Điều 10`) from free text.
 */
export function extractArticleFromText(text) {
  if (typeof text !== "string") return null;
  const match = ARTICLE_RE.exec(text);
  return match ? match[0] : null;
}

function getConfiguredBaseUrl(vscodeApi) {
  const config = vscodeApi.workspace.getConfiguration("dosLaw");
  const raw = config?.get?.("baseUrl", DEFAULT_BASE_URL) ?? DEFAULT_BASE_URL;
  return validateBaseUrl(raw);
}

/**
 * Reads API key exclusively from VS Code SecretStorage (never plaintext settings).
 * Optionally prompts the user via a password-masked InputBox if missing.
 */
export async function resolveApiKey(context, vscodeApi, { promptIfMissing = true } = {}) {
  const existing = (await context.secrets.get(API_KEY_SECRET_KEY))?.trim() ?? "";
  if (existing) {
    return existing;
  }
  if (!promptIfMissing) {
    return "";
  }
  const entered = await vscodeApi.window.showInputBox({
    prompt: "Enter your DOS.AI Legal API key (stored securely in VS Code SecretStorage)",
    placeHolder: "dos_sk_...",
    password: true,
    ignoreFocusOut: true,
  });
  const trimmed = typeof entered === "string" ? entered.trim() : "";
  if (!trimmed) {
    return "";
  }
  await context.secrets.store(API_KEY_SECRET_KEY, trimmed);
  return trimmed;
}

function makeRange(vscodeApi, startLine, startChar, endLine, endChar) {
  return new vscodeApi.Range(
    new vscodeApi.Position(startLine, startChar),
    new vscodeApi.Position(endLine, endChar)
  );
}

/**
 * Formats a Canonical URI effectiveness hover card as Markdown.
 */
export function formatHoverMarkdown(uriInfo, effectiveness = null) {
  const lines = [`**DOS.AI Canonical Legal URI**: \`${uriInfo.uri}\``];

  if (!uriInfo.valid) {
    lines.push("", `⚠️ **Invalid Canonical URI**: ${uriInfo.error}`);
    return lines.join("\n");
  }

  if (uriInfo.docType === "vbhn") {
    lines.push(
      "",
      "ℹ️ **Consolidated Text (VBHN)**: Reference consolidation only — verify operative amending acts before relying on statutory text."
    );
  }

  if (!effectiveness) {
    lines.push(
      "",
      `Document type: \`${uriInfo.docType}\` · Year: \`${uriInfo.year}\``,
      "",
      "_Run any DOS Law command to store your API key in VS Code SecretStorage for live point-in-time effectiveness previews._"
    );
    return lines.join("\n");
  }

  lines.push(
    "",
    `- **Status** (as of \`${effectiveness.as_of_date}\`): \`${effectiveness.effectiveness_status}\``
  );
  if (Array.isArray(effectiveness.valid_range) && effectiveness.valid_range.length === 2) {
    const [from, to] = effectiveness.valid_range;
    lines.push(`- **Valid range**: \`${from ?? "unknown"}\` → \`${to ?? "present"}\``);
  }
  if (Array.isArray(effectiveness.modifying_edges) && effectiveness.modifying_edges.length > 0) {
    const operativeEdges = [];
    const vbhnEdges = [];
    for (const edge of effectiveness.modifying_edges) {
      if (isConsolidatedLegalDocRef(edge.source_node_uri, "", "")) {
        vbhnEdges.push(edge);
      } else {
        operativeEdges.push(edge);
      }
    }
    if (operativeEdges.length > 0) {
      lines.push("", "**Operative Modifying Acts:**");
      for (const edge of operativeEdges.slice(0, 5)) {
        lines.push(
          `- \`${edge.relation_type}\` by \`${edge.source_node_uri}\` (effective \`${edge.effective_from}\`)`
        );
      }
    }
    if (vbhnEdges.length > 0) {
      lines.push("", "**Consolidated VBHN References (non-operative):**");
      for (const edge of vbhnEdges.slice(0, 5)) {
        lines.push(
          `- \`${edge.relation_type}\` via \`${edge.source_node_uri}\` (\`${edge.effective_from}\`)`
        );
      }
    }
  }
  if (Array.isArray(effectiveness.warnings) && effectiveness.warnings.length > 0) {
    lines.push("", "**Warnings:**");
    for (const w of effectiveness.warnings) {
      lines.push(`- ${w}`);
    }
  }
  return lines.join("\n");
}

/**
 * Audits all Canonical ELI/AKN URIs in a Markdown/plaintext document and publishes VS Code Diagnostics.
 * - Malformed Canonical URIs are always flagged offline as Error.
 * - When a live `client` is provided, valid URIs are checked via `POST /v1/law/effectiveness`.
 */
export async function auditDocumentCitations(
  document,
  diagnosticCollection,
  { client = null, vscodeApi, asOfDate = todayIsoDate(), apiKeyForRedaction = "" } = {}
) {
  if (!document || !SUPPORTED_LANGUAGES.includes(document.languageId)) {
    return [];
  }
  const text = document.getText();
  const occurrences = extractCanonicalUris(text);
  const diagnostics = [];

  const effectivenessCache = new Map();

  for (const occ of occurrences) {
    const range = makeRange(vscodeApi, occ.line, occ.character, occ.endLine, occ.endCharacter);

    if (!occ.valid) {
      const diag = new vscodeApi.Diagnostic(
        range,
        `Invalid Canonical ELI/AKN URI "${occ.raw}": ${occ.error}`,
        vscodeApi.DiagnosticSeverity.Error
      );
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = "INVALID_CANONICAL_URI";
      diagnostics.push(diag);
      continue;
    }

    if (occ.docType === "vbhn") {
      const diag = new vscodeApi.Diagnostic(
        range,
        `Consolidated VBHN text (${occ.uri}): cite operative statutory enactments alongside VBHN references.`,
        vscodeApi.DiagnosticSeverity.Information
      );
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = "CONSOLIDATED_VBHN_NOTICE";
      diagnostics.push(diag);
    }

    if (!client) {
      continue;
    }

    try {
      let result = effectivenessCache.get(occ.uri);
      if (!result) {
        result = await client.checkEffectiveness({
          docUriOrNodeUri: occ.uri,
          asOfDate,
        });
        effectivenessCache.set(occ.uri, result);
      }

      const status = result?.effectiveness_status;
      if (status === "expired") {
        const diag = new vscodeApi.Diagnostic(
          range,
          `Expired legal citation (${occ.uri}) as of ${result.as_of_date}.`,
          vscodeApi.DiagnosticSeverity.Error
        );
        diag.source = DIAGNOSTIC_SOURCE;
        diag.code = "EXPIRED_CITATION";
        diagnostics.push(diag);
      } else if (status === "amended") {
        const diag = new vscodeApi.Diagnostic(
          range,
          `Amended legal provision (${occ.uri}) as of ${result.as_of_date}: review modifying acts.`,
          vscodeApi.DiagnosticSeverity.Warning
        );
        diag.source = DIAGNOSTIC_SOURCE;
        diag.code = "AMENDED_CITATION";
        diagnostics.push(diag);
      } else if (status === "not_yet_effective") {
        const diag = new vscodeApi.Diagnostic(
          range,
          `Legal provision (${occ.uri}) is not yet effective as of ${result.as_of_date}.`,
          vscodeApi.DiagnosticSeverity.Warning
        );
        diag.source = DIAGNOSTIC_SOURCE;
        diag.code = "NOT_YET_EFFECTIVE";
        diagnostics.push(diag);
      } else if (status !== "effective") {
        // Fail closed on unrecognized or missing effectiveness status.
        const diag = new vscodeApi.Diagnostic(
          range,
          `Insufficient evidence to confirm effectiveness of ${occ.uri} (status: ${String(status)}).`,
          vscodeApi.DiagnosticSeverity.Warning
        );
        diag.source = DIAGNOSTIC_SOURCE;
        diag.code = "INSUFFICIENT_EVIDENCE";
        diagnostics.push(diag);
      }
    } catch (err) {
      const safeMsg = redactSecrets(err?.message || String(err), [apiKeyForRedaction]);
      const diag = new vscodeApi.Diagnostic(
        range,
        `Could not verify ${occ.uri} (fail-closed): ${safeMsg}`,
        vscodeApi.DiagnosticSeverity.Warning
      );
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = "VERIFICATION_UNAVAILABLE";
      diagnostics.push(diag);
    }
  }

  diagnosticCollection.set(document.uri, diagnostics);
  return diagnostics;
}

/**
 * VS Code Extension activation entrypoint.
 *
 * @param {object} context - VS Code ExtensionContext (requires `secrets` and `subscriptions`).
 * @param {object} [vscodeApi] - Optional injected VS Code API object for offline testing.
 * @param {object} [options] - Optional runtime overrides (`fetchImpl`, `timeoutMs`).
 */
export async function activate(context, vscodeApi = null, options = {}) {
  const api = vscodeApi ?? (await import("vscode"));
  const outputChannel = api.window.createOutputChannel("DOS.AI Vietnamese Law");
  const diagnosticCollection = api.languages.createDiagnosticCollection("dos-law-citations");
  const hoverCache = new Map();

  context.subscriptions.push(outputChannel, diagnosticCollection);

  function logSafe(line, secret = "") {
    outputChannel.appendLine(redactSecrets(line, [secret]));
  }

  function buildClient(apiKey) {
    const baseUrl = getConfiguredBaseUrl(api);
    return createDosLawClient({
      baseUrl,
      apiKey,
      fetchImpl: options.fetchImpl ?? globalThis.fetch,
      timeoutMs: options.timeoutMs,
    });
  }

  // Command 1: dosLaw.searchLaws
  const searchLawsCmd = api.commands.registerCommand("dosLaw.searchLaws", async (arg = {}) => {
    let apiKey = "";
    try {
      const query =
        (typeof arg?.query === "string" ? arg.query.trim() : "") ||
        (
          await api.window.showInputBox({
            prompt: "Search Vietnamese legal documents (e.g. hóa đơn điện tử, thuế GTGT)",
            placeHolder: "Enter legal search query...",
          })
        )?.trim();
      if (!query) return null;

      apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
      if (!apiKey) {
        api.window.showWarningMessage("DOS Law: API key is required (stored in VS Code SecretStorage).");
        return null;
      }

      const client = buildClient(apiKey);
      const result = await client.searchLaws({
        query,
        asOfDate: arg?.asOfDate,
        limit: arg?.limit ?? 10,
      });
      const partition = result._partition ?? partitionEvidencePack(result);

      logSafe(`[searchLaws] query="${query}" confidence=${partition.confidence}`, apiKey);

      if (partition.isInsufficientEvidence) {
        const msg =
          "DOS Law: Insufficient evidence returned for this query (fail-closed; no statutory answer synthesized).";
        logSafe(`  WARNING: ${msg}`, apiKey);
        api.window.showWarningMessage(msg);
        return { result, partition };
      }

      logSafe(
        `  Operative items: ${partition.operative.length} | Consolidated VBHN items: ${partition.consolidatedVbhn.length}`,
        apiKey
      );
      for (const item of partition.operative) {
        logSafe(
          `  [OPERATIVE] ${item.doc_number} (${item.node_uri}) [${item.effectiveness_at_date}] - ${item.title ?? item.excerpt?.slice(0, 80) ?? ""}`,
          apiKey
        );
      }
      for (const item of partition.consolidatedVbhn) {
        logSafe(
          `  [CONSOLIDATED VBHN] ${item.doc_number} (${item.node_uri}) [${item.effectiveness_at_date}]`,
          apiKey
        );
      }

      api.window.showInformationMessage(
        `DOS Law: Found ${partition.operative.length} operative and ${partition.consolidatedVbhn.length} VBHN result(s).`
      );
      return { result, partition };
    } catch (err) {
      const safe = redactSecrets(err?.message || String(err), [apiKey]);
      logSafe(`[searchLaws] ERROR: ${safe}`, apiKey);
      api.window.showErrorMessage(`DOS Law search failed: ${safe}`);
      return null;
    }
  });

  // Command 2: dosLaw.searchPrecedents
  const searchPrecedentsCmd = api.commands.registerCommand(
    "dosLaw.searchPrecedents",
    async (arg = {}) => {
      let apiKey = "";
      try {
        apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
        if (!apiKey) {
          api.window.showWarningMessage("DOS Law: API key is required (stored in VS Code SecretStorage).");
          return null;
        }
        const client = buildClient(apiKey);

        if (typeof arg?.slug === "string" && arg.slug.trim()) {
          const detail = await client.getCaseLawPrecedent(arg.slug.trim());
          logSafe(
            `[precedent] ${detail.precedent_number}: ${detail.title} (${detail.status}) — ${detail.source_url}`,
            apiKey
          );
          api.window.showInformationMessage(
            `DOS Law Precedent ${detail.precedent_number}: ${detail.title}`
          );
          return { detail };
        }

        const q =
          (typeof arg?.q === "string" ? arg.q.trim() : "") ||
          (
            await api.window.showInputBox({
              prompt: "Search Supreme People's Court Precedents (Án lệ TANDTC)",
              placeHolder: "e.g. hợp đồng mua bán nhà, thừa kế, lãi suất...",
            })
          )?.trim();
        if (!q) return null;

        const searchResult = await client.searchCaseLawPrecedents({
          q,
          domain: arg?.domain,
          status: arg?.status,
          limit: arg?.limit ?? 10,
        });

        const validItems = searchResult.items.filter((item) =>
          isValidPrecedentSourceUrl(item.source_url)
        );
        const rejectedCount = searchResult.items.length - validItems.length;

        logSafe(
          `[searchPrecedents] q="${q}" total=${searchResult.total} valid=${validItems.length} rejected_urls=${rejectedCount}`,
          apiKey
        );
        for (const item of validItems) {
          logSafe(
            `  ${item.precedent_number} [${item.status}] ${item.title} (${item.source_url})`,
            apiKey
          );
        }

        api.window.showInformationMessage(
          `DOS Law: Found ${validItems.length} verified Supreme Court precedent(s).`
        );
        return { searchResult, validItems, rejectedCount };
      } catch (err) {
        const safe = redactSecrets(err?.message || String(err), [apiKey]);
        logSafe(`[searchPrecedents] ERROR: ${safe}`, apiKey);
        api.window.showErrorMessage(`DOS Law precedent lookup failed: ${safe}`);
        return null;
      }
    }
  );

  // Command 3: dosLaw.verifySelection
  const verifySelectionCmd = api.commands.registerCommand(
    "dosLaw.verifySelection",
    async (arg = {}) => {
      let apiKey = "";
      try {
        const editor = api.window.activeTextEditor;
        const selectedText =
          (typeof arg?.text === "string" ? arg.text.trim() : "") ||
          (editor ? editor.document.getText(editor.selection).trim() : "");

        if (!selectedText) {
          api.window.showWarningMessage("DOS Law: Select a legal claim or citation to verify.");
          return null;
        }

        const citedDocNumber =
          (typeof arg?.citedDocNumber === "string" && arg.citedDocNumber.trim()) ||
          extractDocNumberFromText(selectedText) ||
          (
            await api.window.showInputBox({
              prompt: "Enter cited Vietnamese legal document number (e.g. 123/2020/NĐ-CP)",
              placeHolder: "123/2020/NĐ-CP",
            })
          )?.trim();
        if (!citedDocNumber) return null;

        const citedArticle =
          (typeof arg?.citedArticle === "string" && arg.citedArticle.trim()) ||
          extractArticleFromText(selectedText) ||
          undefined;

        apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
        if (!apiKey) {
          api.window.showWarningMessage("DOS Law: API key is required (stored in VS Code SecretStorage).");
          return null;
        }

        const client = buildClient(apiKey);
        const verification = await client.verifyCitation({
          claimText: selectedText,
          citedDocNumber,
          citedArticle,
          asOfDate: arg?.asOfDate,
        });
        const partition =
          verification._partition ?? partitionEvidencePack(verification.evidence_pack);

        logSafe(
          `[verifySelection] doc="${citedDocNumber}" verdict=${verification.verdict} confidence=${partition.confidence}`,
          apiKey
        );

        // Publish diagnostic on the active editor selection when verdict is not cleanly supported.
        if (editor?.document) {
          const selectionRange =
            editor.selection && !editor.selection.isEmpty
              ? editor.selection
              : makeRange(api, 0, 0, 0, Math.max(1, selectedText.length));
          const existing = [];
          if (partition.isInsufficientEvidence) {
            const diag = new api.Diagnostic(
              selectionRange,
              `Citation verification fail-closed (insufficient_evidence) for ${citedDocNumber}.`,
              api.DiagnosticSeverity.Warning
            );
            diag.source = DIAGNOSTIC_SOURCE;
            diag.code = "INSUFFICIENT_EVIDENCE";
            existing.push(diag);
          } else if (
            verification.verdict === "expired" ||
            verification.verdict === "contradicted" ||
            verification.verdict === "not_found"
          ) {
            const diag = new api.Diagnostic(
              selectionRange,
              `Citation "${citedDocNumber}" verdict: ${verification.verdict}.`,
              api.DiagnosticSeverity.Error
            );
            diag.source = DIAGNOSTIC_SOURCE;
            diag.code = `CITATION_${verification.verdict.toUpperCase()}`;
            existing.push(diag);
          } else if (verification.verdict === "partially_supported") {
            const diag = new api.Diagnostic(
              selectionRange,
              `Citation "${citedDocNumber}" is only partially supported; review operative text.`,
              api.DiagnosticSeverity.Warning
            );
            diag.source = DIAGNOSTIC_SOURCE;
            diag.code = "CITATION_PARTIALLY_SUPPORTED";
            existing.push(diag);
          }
          diagnosticCollection.set(editor.document.uri, existing);
        }

        if (partition.isInsufficientEvidence) {
          api.window.showWarningMessage(
            `DOS Law: Insufficient evidence to verify citation "${citedDocNumber}" (fail-closed).`
          );
        } else {
          api.window.showInformationMessage(
            `DOS Law Citation Verdict (${citedDocNumber}): ${verification.verdict}`
          );
        }
        return { verification, partition };
      } catch (err) {
        const safe = redactSecrets(err?.message || String(err), [apiKey]);
        logSafe(`[verifySelection] ERROR: ${safe}`, apiKey);
        api.window.showErrorMessage(`DOS Law citation verification failed: ${safe}`);
        return null;
      }
    }
  );

  // Command 4: dosLaw.checkEffectiveness
  const checkEffectivenessCmd = api.commands.registerCommand(
    "dosLaw.checkEffectiveness",
    async (arg = {}) => {
      let apiKey = "";
      try {
        const editor = api.window.activeTextEditor;
        let uriCandidate = typeof arg?.uri === "string" ? arg.uri.trim() : "";
        if (!uriCandidate && editor) {
          const selText = editor.document.getText(editor.selection).trim();
          const uris = extractCanonicalUris(selText);
          if (uris.length > 0) {
            uriCandidate = uris[0].uri;
          }
        }
        if (!uriCandidate) {
          uriCandidate =
            (
              await api.window.showInputBox({
                prompt: "Enter Canonical ELI/AKN URI (e.g. vn/nd/2020/123-nd-cp/art-10)",
                placeHolder: "vn/nd/2020/123-nd-cp",
              })
            )?.trim() ?? "";
        }
        if (!uriCandidate) return null;

        const uriCheck = validateCanonicalUri(uriCandidate);
        if (!uriCheck.valid) {
          api.window.showErrorMessage(`DOS Law: Invalid Canonical URI — ${uriCheck.error}`);
          return null;
        }

        apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
        if (!apiKey) {
          api.window.showWarningMessage("DOS Law: API key is required (stored in VS Code SecretStorage).");
          return null;
        }

        const asOfDate = arg?.asOfDate || todayIsoDate();
        const client = buildClient(apiKey);
        const result = await client.checkEffectiveness({
          docUriOrNodeUri: uriCheck.uri,
          asOfDate,
        });

        logSafe(
          `[checkEffectiveness] uri=${result.uri} as_of=${result.as_of_date} status=${result.effectiveness_status}`,
          apiKey
        );
        api.window.showInformationMessage(
          `DOS Law (${result.uri} @ ${result.as_of_date}): ${result.effectiveness_status}`
        );
        return result;
      } catch (err) {
        const safe = redactSecrets(err?.message || String(err), [apiKey]);
        logSafe(`[checkEffectiveness] ERROR: ${safe}`, apiKey);
        api.window.showErrorMessage(`DOS Law effectiveness check failed: ${safe}`);
        return null;
      }
    }
  );

  context.subscriptions.push(
    searchLawsCmd,
    searchPrecedentsCmd,
    verifySelectionCmd,
    checkEffectivenessCmd
  );

  // Canonical ELI/AKN URI HoverProvider
  const hoverProvider = {
    async provideHover(document, position) {
      if (!document || !SUPPORTED_LANGUAGES.includes(document.languageId)) {
        return null;
      }
      const lineText = document.lineAt(position.line).text;
      const occurrences = extractCanonicalUris(lineText);
      const hit = occurrences.find(
        (occ) => position.character >= occ.character && position.character <= occ.endCharacter
      );
      if (!hit) {
        return null;
      }

      const range = makeRange(api, position.line, hit.character, position.line, hit.endCharacter);
      if (!hit.valid) {
        const md = new api.MarkdownString(formatHoverMarkdown(hit, null));
        return new api.Hover(md, range);
      }

      const apiKey = await resolveApiKey(context, api, { promptIfMissing: false });
      if (!apiKey) {
        const md = new api.MarkdownString(formatHoverMarkdown(hit, null));
        return new api.Hover(md, range);
      }

      const asOfDate = todayIsoDate();
      const cacheKey = `${hit.uri}@${asOfDate}`;
      let effectiveness = hoverCache.get(cacheKey);
      if (!effectiveness) {
        try {
          const client = buildClient(apiKey);
          effectiveness = await client.checkEffectiveness({
            docUriOrNodeUri: hit.uri,
            asOfDate,
          });
          if (hoverCache.size >= MAX_HOVER_CACHE_ENTRIES) {
            const firstKey = hoverCache.keys().next().value;
            hoverCache.delete(firstKey);
          }
          hoverCache.set(cacheKey, effectiveness);
        } catch (err) {
          const safe = redactSecrets(err?.message || String(err), [apiKey]);
          const md = new api.MarkdownString(
            `${formatHoverMarkdown(hit, null)}\n\n⚠️ Live lookup failed: ${safe}`
          );
          return new api.Hover(md, range);
        }
      }

      const md = new api.MarkdownString(formatHoverMarkdown(hit, effectiveness));
      return new api.Hover(md, range);
    },
  };

  const hoverDisposable = api.languages.registerHoverProvider(
    SUPPORTED_LANGUAGES.map((language) => ({ language })),
    hoverProvider
  );
  context.subscriptions.push(hoverDisposable);

  async function auditDocument(document, { asOfDate = todayIsoDate() } = {}) {
    const apiKey = await resolveApiKey(context, api, { promptIfMissing: false });
    const client = apiKey ? buildClient(apiKey) : null;
    return auditDocumentCitations(document, diagnosticCollection, {
      client,
      vscodeApi: api,
      asOfDate,
      apiKeyForRedaction: apiKey,
    });
  }

  // Document lifecycle hooks for Markdown/Contract citation diagnostics
  if (typeof api.workspace.onDidOpenTextDocument === "function") {
    context.subscriptions.push(
      api.workspace.onDidOpenTextDocument((doc) => {
        void auditDocument(doc);
      })
    );
  }
  if (typeof api.workspace.onDidSaveTextDocument === "function") {
    context.subscriptions.push(
      api.workspace.onDidSaveTextDocument((doc) => {
        void auditDocument(doc);
      })
    );
  }
  if (typeof api.workspace.onDidCloseTextDocument === "function") {
    context.subscriptions.push(
      api.workspace.onDidCloseTextDocument((doc) => {
        diagnosticCollection.delete(doc.uri);
      })
    );
  }

  return {
    outputChannel,
    diagnosticCollection,
    hoverProvider,
    auditDocument,
  };
}

export function deactivate() {
  // All resources are disposed automatically via context.subscriptions.
}
