#!/usr/bin/env node
// The `testdrift` executable: wires runCli to the process. Exit codes are
// set through process.exitCode, so buffered output is flushed before exit.
import { openInBrowser } from './open.js';
import { EXIT_ERROR, runCli } from './run.js';

/** Writes to a stream and waits for the write; a reader that went away (EPIPE) is not an error. */
function writer(stream: NodeJS.WriteStream): (text: string) => Promise<void> {
  // Write errors are reported through the callback below; without a listener
  // an EPIPE would also be thrown as an unhandled 'error' event.
  stream.on('error', () => undefined);
  return (text) =>
    new Promise((resolve, reject) => {
      stream.write(text, (error) => {
        if (error && (error as NodeJS.ErrnoException).code !== 'EPIPE') reject(error);
        else resolve();
      });
    });
}

try {
  process.exitCode = await runCli(process.argv.slice(2), {
    cwd: process.cwd(),
    env: process.env,
    stdin: () => process.stdin,
    stdinIsTTY: process.stdin.isTTY,
    stderrIsTTY: process.stderr.isTTY,
    stdoutIsTTY: process.stdout.isTTY,
    writeStdout: writer(process.stdout),
    writeStderr: writer(process.stderr),
    openFile: openInBrowser,
  });
} catch (error) {
  // A bug, not a verdict: exit with 2 so CI does not read it as FAIL or PASS.
  process.stderr.write(`testdrift: internal error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = EXIT_ERROR;
}
