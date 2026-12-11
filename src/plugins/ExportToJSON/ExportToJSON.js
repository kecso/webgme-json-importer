/*globals define*/
/*eslint-env node, browser*/

define([
  "webgme-json-importer/JSONImporter",
  "text!./metadata.json",
  "plugin/PluginBase",
], function (JSONImporter, pluginMetadata, PluginBase) {
  "use strict";
  pluginMetadata = JSON.parse(pluginMetadata);

  class ExportToJSON extends PluginBase {
    constructor() {
      super();
      this.pluginMetadata = pluginMetadata;
    }

    async main() {
      const importer = new JSONImporter(this.core, this.rootNode);
      const json = await importer.toJSON(this.activeNode);
      const nodeName = this.core.getAttribute(this.activeNode, "name");
      await this.addFile(`${nodeName}.json`, JSON.stringify(json, null, 2));
      const stale = importer.staleReferences;
      if (stale.length > 0) {
        this.logger.warn(
          `Skipped ${stale.length} reference(s) whose target does not exist; see stale-references.json.`,
        );
        this.createMessage(
          this.activeNode,
          `Skipped ${stale.length} reference(s) whose target does not exist.`,
          "warning",
        );
        await this.addFile("stale-references.json", JSON.stringify(stale, null, 2));
      }
      this.result.setSuccess(true);
    }
  }

  ExportToJSON.metadata = pluginMetadata;

  return ExportToJSON;
});
