/**
 * Zero-dependency, runtime-agnostic Obsidian Community Plugin controller
 * (`manifest.json` -> `0.48.0`, `main.js` entrypoint).
 *
 * Zero `node:*` imports — compatible with Obsidian Desktop and Obsidian Mobile
 * (`isDesktopOnly: false`) using strictly safe Markdown APIs (zero raw HTML injection).
 *
 * Commands registered in Obsidian:
 * - `audit-active-note`: Audits the active Markdown note and inserts/updates a safe callout + frontmatter.
 * - `audit-vault-citations`: Audits all Markdown notes in the vault and writes `Legal-Audit-Report.md`.
 * - `insert-disclaimer-callout`: Appends the bilingual EN/VI non-professional-advice callout.
 *
 * @license Apache-2.0
 */

import {
  ASCII_CONTROL_RE,
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  formatVietnamIsoDate,
  redactSecrets,
  validateDosLawBaseUrl,
  validateIsoDate,
} from "./core-security.mjs";
import { DosLawClient } from "./dos-client.mjs";
import { renderVaultAuditReport } from "./formatter.mjs";
import { auditMarkdownNote, summarizeCitations } from "./note-auditor.mjs";
import { VAULT_REPORT_MARKER } from "./parser.mjs";

const EXCLUDED_VAULT_DIRS = new Set([".obsidian", ".trash", ".git", "node_modules", ".smart-env"]);

export function isMarkdownVaultFile(file) {
  if (!file || typeof file !== "object") return false;
  if (typeof file.extension === "string" && file.extension.length > 0) {
    return file.extension.toLowerCase() === "md";
  }
  return typeof file.path === "string" && file.path.toLowerCase().endsWith(".md");
}

export const DEFAULT_PLUGIN_SETTINGS = Object.freeze({
  dosApiKey: "",
  dosBaseUrl: DEFAULT_DOS_LAW_BASE_URL,
  offlineMode: true,
  asOfDate: "",
  reportPath: "Legal-Audit-Report.md",
  writeNoteCallouts: true,
});

/**
 * Strictly validates an Obsidian vault-relative report path, rejecting:
 * - ASCII control / NUL characters
 * - leading `/` (including backslash-encoded `\\evil\\...`)
 * - Windows drive prefixes (`C:\...` / `C:/...`)
 * - `..` traversal segments
 * - excluded directories (`.obsidian`, `.trash`, `.git`, `node_modules`)
 * - non-`.md` file extensions
 */
export function sanitizePluginReportPath(rawPath) {
  const raw = String(rawPath ?? DEFAULT_PLUGIN_SETTINGS.reportPath);
  if (ASCII_CONTROL_RE.test(raw)) {
    throw new Error("Invalid Obsidian vault report path: control characters are disallowed");
  }
  const normalized = raw.trim().replace(/\\/g, "/");
  const segments = normalized.split("/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/.test(normalized) ||
    segments.includes(".") ||
    segments.includes("..") ||
    segments.includes("") ||
    segments.some((s) => EXCLUDED_VAULT_DIRS.has(s)) ||
    !normalized.toLowerCase().endsWith(".md")
  ) {
    throw new Error(
      `Invalid Obsidian vault report path "${raw.trim()}": must be a relative .md path inside the vault without '..'`
    );
  }
  return normalized;
}

class DefaultBasePlugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest;
  }
}

/**
 * Factory returning a plugin class extending the given `BasePlugin`
 * (Obsidian's real `Plugin` class in `main.js`, or `DefaultBasePlugin` in standalone ESM/tests).
 */
export function createObsidianPluginClass(BasePlugin = DefaultBasePlugin) {
  return class DosLawCitationAuditorPlugin extends BasePlugin {
    constructor(app, manifest, { notify = null, fetchImpl = globalThis.fetch } = {}) {
      super(app, manifest);
      this.settings = { ...DEFAULT_PLUGIN_SETTINGS };
      this.registeredCommands = [];
      this.fetchImpl = fetchImpl;
      this._notify =
        typeof notify === "function"
          ? notify
          : (msg) => {
              if (typeof globalThis.Notice === "function") {
                // eslint-disable-next-line no-new
                new globalThis.Notice(msg);
              }
            };
    }

    async loadSettings() {
      const saved = typeof this.loadData === "function" ? await this.loadData() : null;
      const merged = { ...DEFAULT_PLUGIN_SETTINGS, ...(saved || {}) };

      try {
        merged.dosBaseUrl = validateDosLawBaseUrl(merged.dosBaseUrl || DEFAULT_DOS_LAW_BASE_URL);
      } catch (err) {
        merged.dosBaseUrl = DEFAULT_DOS_LAW_BASE_URL;
        this._notify(
          `DOS Law Auditor: Reset invalid dosBaseUrl in data.json to default (${err.message}).`
        );
      }

      try {
        merged.reportPath = sanitizePluginReportPath(merged.reportPath);
      } catch (err) {
        merged.reportPath = DEFAULT_PLUGIN_SETTINGS.reportPath;
        this._notify(
          `DOS Law Auditor: Reset invalid reportPath in data.json to default (${err.message}).`
        );
      }

      if (merged.asOfDate) {
        try {
          merged.asOfDate = validateIsoDate(merged.asOfDate, "asOfDate");
        } catch (err) {
          merged.asOfDate = "";
          this._notify(
            `DOS Law Auditor: Reset invalid asOfDate in data.json to default (${err.message}).`
          );
        }
      }

      this.settings = merged;
      return this.settings;
    }

    async saveSettings(nextSettings) {
      const merged = { ...this.settings, ...(nextSettings || {}) };
      merged.dosBaseUrl = validateDosLawBaseUrl(merged.dosBaseUrl || DEFAULT_DOS_LAW_BASE_URL);
      merged.reportPath = sanitizePluginReportPath(merged.reportPath);
      if (merged.asOfDate) {
        merged.asOfDate = validateIsoDate(merged.asOfDate, "asOfDate");
      }
      this.settings = merged;
      if (typeof this.saveData === "function") {
        await this.saveData(this.settings);
      }
      return this.settings;
    }

    addCommand(cmd) {
      this.registeredCommands.push(cmd);
      if (typeof super.addCommand === "function") {
        return super.addCommand(cmd);
      }
      return cmd;
    }

    async onload() {
      await this.loadSettings();

      this.addCommand({
        id: "audit-active-note",
        name: "DOS Law: Audit active note citations",
        callback: () => this.auditActiveNote(),
      });

      this.addCommand({
        id: "audit-vault-citations",
        name: "DOS Law: Audit all vault notes & update report",
        callback: () => this.auditEntireVault(),
      });

      this.addCommand({
        id: "insert-disclaimer-callout",
        name: "DOS Law: Insert bilingual EN/VI disclaimer callout",
        callback: () => this.insertDisclaimerCallout(),
      });
    }

    onunload() {
      this.registeredCommands = [];
    }

    #createClient({ allowLoopback = false } = {}) {
      if (this.settings.offlineMode) return null;
      return new DosLawClient({
        apiKey: this.settings.dosApiKey,
        baseUrl: this.settings.dosBaseUrl,
        allowLoopback,
        fetchImpl: this.fetchImpl,
        cache: new Map(),
      });
    }

    async auditActiveNote({ allowLoopback = false } = {}) {
      const file = this.app?.workspace?.getActiveFile?.();
      if (!file || !isMarkdownVaultFile(file)) {
        this._notify("DOS Law Auditor: Open a Markdown (.md) note before auditing.");
        return null;
      }

      const secrets = [this.settings.dosApiKey].filter(Boolean);
      try {
        const originalContent = await this.app.vault.read(file);
        if (originalContent.includes(VAULT_REPORT_MARKER)) {
          this._notify("DOS Law Auditor: Skipping generated vault audit report.");
          return null;
        }
        const client = this.#createClient({ allowLoopback });
        const result = await auditMarkdownNote({
          relPath: file.path,
          content: originalContent,
          asOfDate: this.settings.asOfDate || formatVietnamIsoDate(),
          offline: this.settings.offlineMode,
          dosClient: client,
          secretsToRedact: secrets,
        });

        // Never overwrite the note if live verification had transient/auth errors.
        if (this.settings.writeNoteCallouts && result.changed && result.errors.length === 0) {
          if (typeof this.app.vault.process === "function") {
            await this.app.vault.process(file, (current) => {
              if (current !== originalContent) {
                throw new Error(
                  `Refusing to overwrite "${file.path}": note was modified concurrently during audit.`
                );
              }
              return result.updatedMarkdown;
            });
          } else {
            const latest = await this.app.vault.read(file);
            if (latest !== originalContent) {
              throw new Error(
                `Refusing to overwrite "${file.path}": note was modified concurrently during audit.`
              );
            }
            await this.app.vault.modify(file, result.updatedMarkdown);
          }
        }

        if (result.errors.length > 0) {
          this._notify(
            `DOS Law Auditor (${result.status}): ${result.errors.length} error(s) — note not updated (${result.errors[0].message}).`
          );
        } else {
          this._notify(
            `DOS Law Auditor (${result.status}): ${result.summary.total} citations, ${result.summary.superseded} superseded, ${result.summary.driftAlerts} drift alerts.`
          );
        }
        return result;
      } catch (err) {
        const safe = redactSecrets(err?.message || String(err), secrets);
        this._notify(`DOS Law Auditor error: ${safe}`);
        throw new Error(safe);
      }
    }

    async auditEntireVault({ allowLoopback = false } = {}) {
      const secrets = [this.settings.dosApiKey].filter(Boolean);
      try {
        const reportPath = sanitizePluginReportPath(this.settings.reportPath);
        const asOfDate = this.settings.asOfDate || formatVietnamIsoDate();
        const files = (this.app?.vault?.getMarkdownFiles?.() || []).filter(
          (f) => f.path !== reportPath
        );
        const client = this.#createClient({ allowLoopback });

        const notes = [];
        const errors = [];
        for (const file of files) {
          try {
            const content = await this.app.vault.read(file);
            if (content.includes(VAULT_REPORT_MARKER)) {
              continue;
            }
            const audited = await auditMarkdownNote({
              relPath: file.path,
              content,
              asOfDate,
              offline: this.settings.offlineMode,
              dosClient: client,
              secretsToRedact: secrets,
            });
            errors.push(...audited.errors);
            notes.push(audited);
          } catch (noteErr) {
            const safeMsg = redactSecrets(noteErr?.message || String(noteErr), secrets);
            errors.push({ relPath: file.path, key: "note:audit", message: safeMsg });
            notes.push({
              relPath: file.path,
              status: "action_required",
              summary: summarizeCitations([], 1),
              citations: [],
              calloutMarkdown: "",
              changed: false,
              error: safeMsg,
            });
          }
        }

        const counts = {
          notesScanned: notes.length,
          notesWithIssues: notes.filter((n) => n.status !== "clean" && n.status !== "unverified")
            .length,
          notesUpdated: 0,
          totalCitations: notes.reduce((a, n) => a + n.summary.total, 0),
          valid: notes.reduce((a, n) => a + n.summary.valid, 0),
          unverified: notes.reduce((a, n) => a + (n.summary.unverified ?? 0), 0),
          superseded: notes.reduce((a, n) => a + n.summary.superseded, 0),
          expired: notes.reduce((a, n) => a + n.summary.expired, 0),
          amended: notes.reduce((a, n) => a + n.summary.amended, 0),
          driftAlerts: notes.reduce((a, n) => a + n.summary.driftAlerts, 0),
          invalid: notes.reduce((a, n) => a + n.summary.invalid, 0),
          errors: errors.length,
        };

        const vaultReport = {
          mode: this.settings.offlineMode ? "offline_dry_run" : "live_audit",
          asOfDate,
          counts,
          notes,
          skippedSymlinks: [],
          errors,
          disclaimer: BILINGUAL_DISCLAIMER,
        };

        const reportMarkdown = renderVaultAuditReport(vaultReport);
        const existing = this.app?.vault?.getAbstractFileByPath?.(reportPath);
        if (existing) {
          const existingContent = await this.app.vault.read(existing);
          if (!existingContent.includes(VAULT_REPORT_MARKER)) {
            throw new Error(
              `Refusing to overwrite existing user note at "${reportPath}" (missing generated-report marker)`
            );
          }
          await this.app.vault.modify(existing, reportMarkdown);
        } else if (typeof this.app?.vault?.create === "function") {
          // Ensure nested parent folders exist before creating the report (Obsidian vault.create requires them).
          const pathParts = reportPath.split("/");
          if (pathParts.length > 1 && typeof this.app?.vault?.createFolder === "function") {
            let folderCursor = "";
            for (let i = 0; i < pathParts.length - 1; i += 1) {
              folderCursor = folderCursor ? `${folderCursor}/${pathParts[i]}` : pathParts[i];
              if (!this.app?.vault?.getAbstractFileByPath?.(folderCursor)) {
                await this.app.vault.createFolder(folderCursor);
              }
            }
          }
          await this.app.vault.create(reportPath, reportMarkdown);
        }

        const errSuffix = counts.errors > 0 ? `, ${counts.errors} error(s)` : "";
        this._notify(
          `DOS Law Vault Audit complete: ${counts.notesScanned} notes, ${counts.totalCitations} citations, ${counts.superseded} superseded, ${counts.driftAlerts} drift alerts${errSuffix}.`
        );
        return { ...vaultReport, reportMarkdown, reportPath };
      } catch (err) {
        const safe = redactSecrets(err?.message || String(err), secrets);
        this._notify(`DOS Law Vault Audit error: ${safe}`);
        throw new Error(safe);
      }
    }

    async insertDisclaimerCallout() {
      const file = this.app?.workspace?.getActiveFile?.();
      if (!file || !isMarkdownVaultFile(file)) {
        this._notify("DOS Law Auditor: Open a Markdown (.md) note first.");
        return null;
      }
      const block = [
        "> [!info] Non-Professional Advice Disclaimer / Miễn trừ trách nhiệm",
        `> **EN:** ${BILINGUAL_DISCLAIMER.en}`,
        ">",
        `> **VI:** ${BILINGUAL_DISCLAIMER.vi}`,
      ].join("\n");

      const appendBlock = (content) => `${content.trimEnd()}\n\n${block}\n`;
      if (typeof this.app.vault.process === "function") {
        let updated = "";
        await this.app.vault.process(file, (current) => {
          updated = appendBlock(current);
          return updated;
        });
        this._notify("DOS Law Auditor: Inserted bilingual EN/VI disclaimer callout.");
        return updated;
      }

      const content = await this.app.vault.read(file);
      const updated = appendBlock(content);
      await this.app.vault.modify(file, updated);
      this._notify("DOS Law Auditor: Inserted bilingual EN/VI disclaimer callout.");
      return updated;
    }
  };
}

export const DosLawCitationAuditorPlugin = createObsidianPluginClass(DefaultBasePlugin);

export default DosLawCitationAuditorPlugin;
