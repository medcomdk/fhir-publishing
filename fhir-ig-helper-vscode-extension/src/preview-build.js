const { checkCancelled } = require('./process');
const { requirePreviewBuild } = require('./preview');
const { runGenonce } = require('./publisher');

async function runPublisherBuild(root, signal, log) {
  const taskOutput = await runGenonce({ root, signal, log });
  checkCancelled(signal);
  try {
    await requirePreviewBuild(root);
  } catch (error) {
    throw Object.assign(new Error('The Publisher build finished, but the files needed for preview are still missing. ' + error.message, { cause: error }), taskOutput);
  }
}

module.exports = { runPublisherBuild };
