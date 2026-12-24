/**
 * Obsidian Community Plugin CommonJS entrypoint (`manifest.json` v0.42.0).
 *
 * Extends Obsidian's native `Plugin` class, registers real commands via `this.addCommand`,
 * persists settings via `this.loadData()` / `this.saveData()`, and delegates auditing to
 * the zero-dependency, runtime-agnostic ESM controller in `./src/obsidian-plugin.mjs`
 * (zero `node:*` imports — compatible with Obsidian Desktop and Mobile).
 *
 * @license Apache-2.0
 */

"use strict";

const { Plugin, Notice } = require("obsidian");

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
  }

  onunload() {
    if (this._controller) {
      this._controller.onunload();
      this._controller = null;
    }
  }
}

module.exports = DosLawCitationAuditorObsidianPlugin;
