const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { runProcess, checkCancelled } = require('./process');
const { confirmPreviewAction, resolveJekyllPath, runPreviewTask } = require('./preview-setup');
const { configureTemplate, trustTemplates, TEMPLATES } = require('./publisher-template');

function checkerInvocation(jekyllPath, { install = false, build = false, settingsPath } = {}) {
  const windows = process.platform === 'win32';
  const script = path.join(__dirname, '..', windows ? 'check-genonce-tools.ps1' : 'check-genonce-tools.sh');
  return {
    executable: windows ? 'powershell.exe' : 'bash',
    args: windows
      ? ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
        '-JekyllPath', jekyllPath, ...(install ? ['-Install'] : []),
        ...(build ? ['-RunGenonce', '-SettingsPath', settingsPath] : [])]
      : [script, '--jekyll-path', jekyllPath, '--node-executable', process.execPath,
        ...(install ? ['--install'] : []), ...(build ? ['--run-genonce', '--', '-fhir-settings', settingsPath] : [])],
  };
}

function publisherTask(root, name, invocation) {
  const task = new vscode.Task(
    { type: 'fhirIg.publisherBuild', root }, vscode.TaskScope.Workspace,
    `${name} (${root})`, 'MedCom FHIR IG Helper',
    new vscode.ProcessExecution(invocation.executable, invocation.args, { cwd: root }),
  );
  task.presentationOptions = {
    reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated,
    clear: true, showReuseMessage: false,
  };
  return task;
}

async function ensurePublisherTools(root, jekyllPath, signal, log) {
  const invocation = checkerInvocation(jekyllPath);
  const result = await runProcess(invocation.executable, invocation.args, { cwd: root, signal, onOutput: log });
  if (result.code === 0) return resolveJekyllPath(jekyllPath);
  if (result.code !== 2) throw new Error(`Could not check genonce prerequisites (exit ${result.code}). ${result.output}`);
  const install = await confirmPreviewAction(signal,
    `${result.output.trim()} Install the missing prerequisites automatically? Installation may request administrator access.`,
    'Install Build Prerequisites');
  checkCancelled(signal);
  if (!install) throw new Error('genonce was not started because required build tools are missing. Install them and retry.');
  const task = publisherTask(root, 'Install genonce prerequisites', checkerInvocation(jekyllPath, { install: true }));
  await runPreviewTask(task, signal, 'Build prerequisite installation');
  return resolveJekyllPath(jekyllPath);
}

async function runGenonce({ root, signal, log = () => {}, beforeBuild = async () => {} }) {
  checkCancelled(signal);
  const script = process.platform === 'win32' ? '_genonce.bat' : '_genonce.sh';
  try {
    if (!(await fs.stat(path.join(root, script))).isFile()) throw new Error('Not a file');
  } catch (error) {
    throw new Error(`Cannot run genonce: ${path.join(root, script)} was not found. Add the guide's Publisher build script and retry.`, { cause: error });
  }
  if (!await vscode.workspace.saveAll(false)) throw new Error('Save the implementation guide files before building.');
  checkCancelled(signal);
  const settings = vscode.workspace.getConfiguration('fhirIg', vscode.Uri.file(root));
  const jekyllPath = await ensurePublisherTools(root,
    resolveJekyllPath(settings.get('preview.jekyllPath', 'jekyll')), signal, log);
  // Installation can take minutes; include edits made while it was running.
  if (!await vscode.workspace.saveAll(false)) throw new Error('Save the implementation guide files before building.');
  checkCancelled(signal);
  const template = await configureTemplate(root, settings.get('publisher.template', 'medcom'), log, signal);
  const settingsPath = await trustTemplates(template, log, signal);
  await beforeBuild();
  checkCancelled(signal);
  const task = publisherTask(root, 'Full IG Publisher build', checkerInvocation(jekyllPath, { build: true, settingsPath }));
  log(`Running ${script} in ${root}. See the ${task.name} terminal for build output.\n`);
  return runPreviewTask(task, signal, 'Full Publisher build');
}

async function selectTemplate(uri) {
  if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before changing its Publisher template.');
  const { chooseConfig } = require('./project');
  const signal = new AbortController().signal;
  const config = await chooseConfig(uri, signal, 'Select the implementation guide template to change');
  if (!config) return;
  const selection = await vscode.window.showQuickPick([
    { label: 'MedCom FHIR IG template (default)', description: TEMPLATES.medcom, value: 'medcom' },
    { label: 'Legacy MedCom IG template', description: TEMPLATES.legacy, value: 'legacy' },
  ], { title: 'Select Publisher template' });
  if (!selection) return;
  if (!await vscode.workspace.saveAll(false)) throw new Error('Save the implementation guide files before changing the template.');
  await configureTemplate(path.dirname(config.fsPath), selection.value);
  const settings = vscode.workspace.getConfiguration('fhirIg', config);
  await settings.update('publisher.template', selection.value, vscode.ConfigurationTarget.WorkspaceFolder);
  await vscode.window.showInformationMessage('Publisher template updated in ig.ini. Run genonce to rebuild with the selected template.');
}

module.exports = { runGenonce, selectTemplate };
