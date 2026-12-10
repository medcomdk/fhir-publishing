const vscode = require('vscode');

function showTaskOutput(error, output) {
  const terminals = vscode.window.terminals || [];
  for (let cause = error; cause; cause = cause.cause) {
    const terminal = terminals.includes(cause.taskTerminal) ? cause.taskTerminal
      : cause.taskName && terminals.find((candidate) =>
        candidate.name === cause.taskName || candidate.name === `Task - ${cause.taskName}`);
    if (terminal) {
      try { terminal.show(false); return; } catch { /* The terminal may have closed. */ }
    }
  }
  output.show(false);
}

module.exports = { showTaskOutput };
