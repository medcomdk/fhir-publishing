const fs = require('node:fs/promises');
const path = require('node:path');
const { readConfig } = require('./config');
const { createCommandRunner } = require('./commands');
const { validateResources } = require('./sdk-resources');

async function requireSdkPackage(root, runGenonce = false) {
  const packagePath = path.join(root, 'output', 'package.tgz');
  try {
    if (!(await fs.stat(packagePath)).isFile()) throw new Error('Not a file');
  } catch (error) {
    throw new Error(runGenonce
      ? `genonce did not create "${packagePath}". See the Publisher build terminal for details.`
      : `SDK validation cannot start because the IG package was not found at "${packagePath}". ` +
        '"Run genonce" was not selected, so no package was built. ' +
        'Run "Validate with SDK" again and select "Run genonce", or build the package manually first.', { cause: error });
  }
  return packagePath;
}

async function validateIgWithSdk({
  configPath,
  workspaceRoot = path.dirname(configPath),
  dotnetPath = 'dotnet',
  runGenonce = true,
  terminologyServer = 'https://tx.hl7europe.eu/r4',
  signal,
  log = () => {},
  progress = () => {},
  onResult = () => {},
  run,
  build,
}) {
  const root = workspaceRoot;
  const config = readConfig(await fs.readFile(configPath, 'utf8'));
  if (config.spec !== 'r4') throw new Error('The SDK validator supports FHIR R4 (4.0.x) only.');
  if (!runGenonce) await requireSdkPackage(root);
  const commands = createCommandRunner({ cwd: root, signal, log, run });
  progress('Checking .NET SDK');
  await commands.runRequiredCommand(dotnetPath, ['--version']);

  const packagePath = path.join(root, 'output', 'package.tgz');
  let taskOutput;
  if (runGenonce) {
    // A requested rebuild must produce a new package, even if the script exits 0.
    progress('Preparing genonce and rebuilding the implementation guide');
    const runBuild = build || require('./publisher').runGenonce;
    taskOutput = await runBuild({ root, signal, log, beforeBuild: () => fs.rm(packagePath, { force: true }) });
  } else {
    log('\nSkipped genonce; using the existing package and published Bundles in output.\n');
  }
  try {
    await requireSdkPackage(root, runGenonce);
  } catch (error) {
    throw Object.assign(error, taskOutput);
  }

  log(`\nValidating with profiles from ${packagePath}.\n`);
  const summary = await validateResources({
    root, commands, dotnetPath, packagePath, terminologyServer,
    signal, log, progress, onResult,
  });
  log(`\nValidated: ${summary.validated}\nPassed: ${summary.passed}\nFailed: ${summary.failed}\nSkipped: ${summary.skipped}\n`);
  return summary;
}

module.exports = { validateIgWithSdk, requireSdkPackage };
