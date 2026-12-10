const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { chooseConfig } = require('./project');
const { previewPagePrefix } = require('./preview-layout');
const { requirePreviewBuild } = require('./preview');
const { resolveJekyllPath } = require('./preview-setup');

async function previewReport(config) {
  const root = path.dirname(config.fsPath);
  const lines = [
    `Live preview diagnostics: ${new Date().toISOString()}`,
    `VS Code: ${vscode.version}; extension: ${require('../package.json').version}`,
    `Extension host: ${process.platform} ${process.arch}; Node ${process.version}; remote: ${vscode.env.remoteName || 'none'}`,
    `Config URI: ${config.toString()}`,
    `Selected guide: ${root}`,
    `Workspace folders: ${(vscode.workspace.workspaceFolders || []).map((folder) => folder.uri.toString()).join(', ')}`,
    `Jekyll: ${resolveJekyllPath(vscode.workspace.getConfiguration('fhirIg', config).get('preview.jekyllPath', 'jekyll'))}`,
  ];
  async function describe(relative) {
    const file = path.resolve(root, relative);
    try {
      const stat = await fs.stat(file);
      await fs.access(file, fs.constants.R_OK);
      const real = await fs.realpath(file);
      lines.push(`OK ${file}: ${stat.isDirectory() ? 'directory' : `${stat.size} bytes`}; modified ${stat.mtime.toISOString()}; resolved ${real}`);
      if (stat.isDirectory()) {
        const entries = await fs.readdir(file);
        lines.push(`  Entries: ${entries.slice(0, 40).join(', ')}${entries.length > 40 ? ', ...' : ''}`);
      }
    } catch (error) {
      lines.push(`FAIL ${file}: ${error.code}: ${error.message}`);
    }
  }
  for (const file of ['.', 'sushi-config.yaml', 'sushi-config.yml', 'ig.ini', 'output', 'output/index.html', 'output/qa.html',
    'temp/pages', 'temp/pages/_config.yml', 'temp/pages/_includes', 'temp/pages/_data/languages.json']) {
    await describe(file);
  }
  try {
    const prefix = await previewPagePrefix(root);
    lines.push(`Detected page prefix: ${prefix || '(root)'}`);
    if (prefix) await describe(`output/${prefix}index.html`);
    await requirePreviewBuild(root);
    lines.push('Publisher files required for preview: READY');
  } catch (error) {
    lines.push(`Publisher files required for preview: ${error.message}`);
  }
  return lines.join('\n') + '\n';
}

async function diagnosePreview(uri) {
  const config = await chooseConfig(uri, new AbortController().signal, 'Select the guide to diagnose');
  if (!config) return;
  const report = await previewReport(config);
  const document = await vscode.workspace.openTextDocument({ language: 'plaintext', content: report });
  await vscode.window.showTextDocument(document);
}

module.exports = { diagnosePreview, previewReport };
