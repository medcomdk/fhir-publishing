const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { parse, modify, applyEdits } = require('jsonc-parser');
const YAML = require('yaml');
const { checkCancelled } = require('./process');

const TEMPLATES = {
  medcom: 'https://github.com/medcomdk/medcom-fhir-ig-template/tree/master',
  legacy: 'https://github.com/hl7dk/medcom-ig-template',
};

async function optionalText(file) {
  try { return await fs.readFile(file, 'utf8'); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

async function configureTemplate(root, selection = 'medcom', log = () => {}, signal) {
  checkCancelled(signal);
  const template = TEMPLATES[selection];
  if (!template) throw new Error(`Unknown Publisher template: ${selection}`);
  const file = path.join(root, 'ig.ini');
  const original = await optionalText(file);
  let content = original;
  if (content === undefined) {
    const configText = await optionalText(path.join(root, 'sushi-config.yaml')) ??
      await optionalText(path.join(root, 'sushi-config.yml'));
    const id = configText && YAML.parse(configText)?.id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9.-]+$/.test(id)) {
      throw new Error(`Cannot create ${file}: sushi-config.yaml needs a valid IG id.`);
    }
    content = `[IG]\nig = fsh-generated/resources/ImplementationGuide-${id}.json\n`;
  }
  const newline = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*\[IG\]\s*(?:[;#].*)?$/i.test(line));
  if (start < 0) {
    throw new Error(`Cannot update ${file}: the [IG] section is missing.`);
  }
  let end = lines.findIndex((line, index) => index > start && /^\s*\[/.test(line));
  if (end < 0) end = lines.length;
  const entries = [];
  for (let index = start + 1; index < end; index++) {
    if (/^\s*template\s*=/i.test(lines[index])) entries.push(index);
  }
  if (entries.length) {
    const index = entries[0];
    const spacing = lines[index].match(/^(\s*template\s*=\s*)/i)[0];
    const comment = lines[index].match(/(\s+[;#].*)$/)?.[0] || '';
    lines[index] = spacing + template + comment;
    for (const duplicate of entries.slice(1).reverse()) lines.splice(duplicate, 1);
  } else {
    lines.splice(start + 1, 0, `template = ${template}`);
  }
  const updated = lines.join(newline);
  if (updated !== original) {
    checkCancelled(signal);
    await fs.writeFile(file, updated.endsWith(newline) ? updated : updated + newline);
    log(`Updated ${file}: template = ${template}\n`);
  }
  return template;
}

async function trustTemplates(template, log = () => {}, signal, settingsPath = path.join(os.homedir(), '.fhir', 'fhir-settings.json')) {
  checkCancelled(signal);
  const original = await optionalText(settingsPath) ?? '{}\n';
  const errors = [];
  // Publisher expects strict JSON; preserve every unrelated setting.
  const settings = parse(original, errors, { disallowComments: true, allowTrailingComma: false });
  if (errors.length || !settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error(`Cannot add template trust: ${settingsPath} is not a valid JSON object.`);
  }
  if (settings.trustedTemplates !== undefined &&
      (!Array.isArray(settings.trustedTemplates) || settings.trustedTemplates.some((entry) => typeof entry !== 'string'))) {
    throw new Error(`Cannot add template trust: trustedTemplates in ${settingsPath} must be an array of template IDs.`);
  }
  const approved = [
    'base.fhir.template', 'fhir.base.template', 'fhir2.base.template',
    'medcom.dk.fhir.ig.template', TEMPLATES.medcom,
    'https://github.com/medcomdk/medcom-fhir-ig-template',
    ...(template === TEMPLATES.legacy ? [TEMPLATES.legacy] : []),
  ];
  const existing = settings.trustedTemplates || [];
  const trusted = [...new Set([...existing, ...approved])];
  if (trusted.length !== existing.length) {
    const updated = applyEdits(original, modify(original, ['trustedTemplates'], trusted, {
      formattingOptions: { insertSpaces: true, tabSize: 2, eol: original.includes('\r\n') ? '\r\n' : '\n' },
    }));
    checkCancelled(signal);
    await fs.mkdir(path.dirname(settingsPath), { recursive: true });
    await fs.writeFile(settingsPath, updated, { mode: 0o600 });
    log(`Trusted MedCom and base templates in ${settingsPath}.\n`);
  }
  return settingsPath;
}

module.exports = { TEMPLATES, configureTemplate, trustTemplates };
