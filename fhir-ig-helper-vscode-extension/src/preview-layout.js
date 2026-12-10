const fs = require('node:fs/promises');
const path = require('node:path');

async function isFile(file) {
  try { return (await fs.stat(file)).isFile(); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return false;
  }
}

async function previewPagePrefix(root) {
  let language;
  try {
    const data = await fs.readFile(path.join(root, 'temp', 'pages', '_data', 'languages.json'), 'utf8');
    language = JSON.parse(data.replace(/^\uFEFF/, '')).defLang;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  // fhir2.base.template keeps redirect pages at the root and the actual pages
  // and narrative includes under the default language (normally en).
  for (const candidate of new Set([language, 'en', ''])) {
    if (candidate === '') {
      if (await isFile(path.join(root, 'output', 'index.html'))) return '';
      continue;
    }
    if (typeof candidate !== 'string' || !/^[a-z][a-z0-9-]*$/i.test(candidate)) continue;
    if (await isFile(path.join(root, 'output', candidate, 'index.html'))) return candidate + '/';
  }
  // Some guides only publish another language (for example da). Detect an
  // unambiguous language folder without relying on stale cached Jekyll pages.
  let entries;
  try { entries = await fs.readdir(path.join(root, 'output'), { withFileTypes: true }); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return '';
  }
  const candidates = [];
  for (const entry of entries) {
    if (entry.isDirectory() && /^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(entry.name) &&
        await isFile(path.join(root, 'output', entry.name, 'index.html'))) candidates.push(entry.name);
  }
  if (candidates.length === 1) return candidates[0] + '/';
  return '';
}

module.exports = { previewPagePrefix };
