/**
 * Zero-dependency Obsidian Community Plugin entrypoint template (`manifest.json` -> `0.42.0`).
 *
 * Designed to run inside Obsidian Desktop & Mobile without any third-party npm dependencies
 * and with strictly safe DOM/Markdown APIs (zero raw HTML string injection).
 *
 * Commands registered in Obsidian:
 * - `audit-active-note`: Audits the active Markdown note and inserts/updates a safe callout + frontmatter.
 * - `audit-vault-citations`: Audits all Markdown notes in the vault and writes `Legal-Audit-Report.md`.
 * - `insert-disclaimer-callout`: Appends the bilingual EN/VI non-professional-advice callout.
 *
 * @license Apache-2.0
 */

import { auditMarkdownNote } from "./auditor.mjs";
import { DosLawClient } from "./dos-client.mjs";
import { renderVaultAuditReport } from "./formatter.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  formatVietnamIsoDate,
  redactSecrets,
  validateDosLawBaseUrl,
  validateIsoDate,
} from "./security.mjs";

export const DEFAULT_PLUGIN_SETTINGS = Object.freeze({
  dosApiKey: "",
  dosBaseUrl: DEFAULT_DOS_LAW_BASE_URL,
  offlineMode: true,
  asOfDate: "",
  reportPath: "Legal-Audit-Report.md",
  writeNoteCallouts: true,
});

function sanitizePluginReportPath(rawPath) {
  const candidate = String(rawPath || DEFAULT_PLUGIN_SETTINGS.reportPath).trim();
  if (
    !candidate ||
    candidate.includes("\0") ||
    candidate.startsWith("/") ||
    candidate.replace(/\\/g, "/").split("/").includes("..") ||
    !candidate.toLowerCase().endsWith(".md")
  ) {
    throw new Error(
      `Invalid Obsidian vault report path "${candidate}": must be a relative .md path without '..'`
    );
  }
  return candidate.replace(/\\/g, "/");
}

/**
 * Obsidian Community Plugin controller class.
 * Compatible with Obsidian's `Plugin` lifecycle (`app`, `manifest`, `loadData`, `saveData`, `addCommand`).
 */
export class DosLawCitationAuditorPlugin {
  constructor(app, manifest, { notify = null, fetchImpl = globalThis.fetch } = {}) {
    this.app = app;
    this.manifest = manifest;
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
    merged.dosBaseUrl = validateDosLawBaseUrl(merged.dosBaseUrl || DEFAULT_DOS_LAW_BASE_URL);
    merged.reportPath = sanitizePluginReportPath(merged.reportPath);
    if (merged.asOfDate) {
      merged.asOfDate = validateIsoDate(merged.asOfDate, "asOfDate");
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
    if (!file) {
      this._notify("DOS Law Auditor: Open a Markdown note before auditing.");
      return null;
    }

    const secrets = [this.settings.dosApiKey].filter(Boolean);
    try {
      const content = await this.app.vault.read(file);
      const client = this.#createClient({ allowLoopback });
      const result = await auditMarkdownNote({
        relPath: file.path,
        content,
        asOfDate: this.settings.asOfDate || formatVietnamIsoDate(),
        offline: this.settings.offlineMode,
        dosClient: client,
        secretsToRedact: secrets,
      });

      if (this.settings.writeNoteCallouts && result.changed) {
        await this.app.vault.modify(file, result.updatedMarkdown);
      }

      this._notify(
        `DOS Law Auditor (${result.status}): ${result.summary.total} citations, ${result.summary.superseded} superseded, ${result.summary.driftAlerts} drift alerts.`
      );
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
        const content = await this.app.vault.read(file);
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
      }

      const counts = {
        notesScanned: notes.length,
        notesWithIssues: notes.filter((n) => n.status !== "clean").length,
        notesUpdated: 0,
        totalCitations: notes.reduce((a, n) => a + n.summary.total, 0),
        valid: notes.reduce((a, n) => a + n.summary.valid, 0),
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
        await this.app.vault.modify(existing, reportMarkdown);
      } else if (typeof this.app?.vault?.create === "function") {
        await this.app.vault.create(reportPath, reportMarkdown);
      }

      this._notify(
        `DOS Law Vault Audit complete: ${counts.notesScanned} notes, ${counts.totalCitations} citations, ${counts.superseded} superseded, ${counts.driftAlerts} drift alerts.`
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
    if (!file) {
      this._notify("DOS Law Auditor: Open a Markdown note first.");
      return null;
    }
    const content = await this.app.vault.read(file);
    const block = [
      "> [!info] Non-Professional Advice Disclaimer / Miễn trừ trách nhiệm",
      `> **EN:** ${BILINGUAL_DISCLAIMER.en}`,
      ">",
      `> **VI:** ${BILINGUAL_DISCLAIMER.vi}`,
    ].join("\n");
    const updated = `${content.replace(/\s+$/, "")}\n\n${block}\n`;
    await this.app.vault.modify(file, updated);
    this._notify("DOS Law Auditor: Inserted bilingual EN/VI disclaimer callout.");
    return updated;
  }
}

export default DosLawCitationAuditorPlugin;
