/**
 * Obsidian Community Plugin CommonJS entrypoint (`manifest.json` v0.50.0).
 *
 * Extends Obsidian's native `Plugin` class, registers real commands via `this.addCommand`,
 * exposes a native `PluginSettingTab` (zero raw HTML injection) backed by `data.json`,
 * persists settings via `this.loadData()` / `this.saveData()`, and delegates auditing to
 * the zero-dependency, runtime-agnostic ESM controller in `./src/obsidian-plugin.mjs`
 * (zero `node:*` imports — compatible with Obsidian Desktop and Mobile).
 *
 * @license Apache-2.0
 */

"use strict";

const obsidian = require("obsidian");
const { Plugin, Notice, PluginSettingTab, Setting } = obsidian;

async function loadPluginControllerModule(app, manifest) {
  if (manifest?.dir && typeof app?.vault?.adapter?.getResourcePath === "function") {
    const resourceUrl = app.vault.adapter.getResourcePath(
      `${manifest.dir}/src/obsidian-plugin.mjs`
    );
    if (resourceUrl) {
      return import(resourceUrl);
    }
  }
  return import("./src/obsidian-plugin.mjs");
}

function createSettingTab(app, plugin) {
  if (typeof PluginSettingTab !== "function" || typeof Setting !== "function") {
    return null;
  }

  class DosLawSettingTab extends PluginSettingTab {
    display() {
      const { containerEl } = this;
      containerEl.empty();
      containerEl.createEl("h2", { text: "DOS Legal Citation Auditor" });

      new Setting(containerEl)
        .setName("Offline mode")
        .setDesc("Use local fixtures only (no network requests). Disable to verify live via https://api.dos.ai/v1/law.")
        .addToggle((toggle) =>
          toggle.setValue(Boolean(plugin._controller.settings.offlineMode)).onChange(async (val) => {
            await plugin._controller.saveSettings({ offlineMode: val });
          })
        );

      new Setting(containerEl)
        .setName("DOS API Key")
        .setDesc("Stored locally in .obsidian/plugins/dos-law-citation-auditor/data.json (never logged).")
        .addText((text) =>
          text
            .setPlaceholder("dos_sk_...")
            .setValue(plugin._controller.settings.dosApiKey || "")
            .onChange(async (val) => {
              await plugin._controller.saveSettings({ dosApiKey: val.trim() });
            })
        );

      new Setting(containerEl)
        .setName("DOS Legal Core Base URL")
        .setDesc("Must remain on allowlisted https://api.dos.ai/v1/law (or beta-api.dos.ai).")
        .addText((text) => {
          text
            .setPlaceholder("https://api.dos.ai/v1/law")
            .setValue(plugin._controller.settings.dosBaseUrl);
          const commitBaseUrl = async () => {
            try {
              await plugin._controller.saveSettings({ dosBaseUrl: text.getValue().trim() });
            } catch (err) {
              new Notice(`Invalid DOS Base URL: ${err.message}`);
            }
          };
          if (text.inputEl && typeof text.inputEl.addEventListener === "function") {
            text.inputEl.addEventListener("blur", commitBaseUrl);
          } else {
            text.onChange(commitBaseUrl);
          }
        });

      new Setting(containerEl)
        .setName("Vault Report Path")
        .setDesc("Relative .md path inside the vault for vault-wide audit reports.")
        .addText((text) => {
          text
            .setPlaceholder("Legal-Audit-Report.md")
            .setValue(plugin._controller.settings.reportPath);
          const commitReportPath = async () => {
            try {
              await plugin._controller.saveSettings({ reportPath: text.getValue().trim() });
            } catch (err) {
              new Notice(`Invalid report path: ${err.message}`);
            }
          };
          if (text.inputEl && typeof text.inputEl.addEventListener === "function") {
            text.inputEl.addEventListener("blur", commitReportPath);
          } else {
            text.onChange(commitReportPath);
          }
        });
    }
  }

  return new DosLawSettingTab(app, plugin);
}

class DosLawCitationAuditorObsidianPlugin extends Plugin {
  constructor(app, manifest) {
    super(app, manifest);
    this._controller = null;
  }

  async onload() {
    const mod = await loadPluginControllerModule(this.app, this.manifest);
    const ControllerClass = mod.createObsidianPluginClass(Plugin);
    const controller = new ControllerClass(this.app, this.manifest, {
      notify: (msg) => new Notice(msg),
    });
    // Wire Obsidian's real Plugin persistence and command registration onto the controller.
    controller.loadData = () => this.loadData();
    controller.saveData = (data) => this.saveData(data);
    controller.addCommand = (cmd) => this.addCommand(cmd);

    this._controller = controller;
    await controller.onload();

    if (typeof this.addSettingTab === "function") {
      const tab = createSettingTab(this.app, this);
      if (tab) {
        this.addSettingTab(tab);
      }
    }
  }

  onunload() {
    if (this._controller) {
      this._controller.onunload();
      this._controller = null;
    }
  }
}

module.exports = DosLawCitationAuditorObsidianPlugin;
