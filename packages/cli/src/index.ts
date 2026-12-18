// Programmatic entry point of the testdrift package. The `testdrift` executable
// is cli.ts; runCli runs the same command with injected input and output.
export { EXIT_ERROR, EXIT_OK, EXIT_VERDICT_FAILED, runCli, type CliIo, type ExitCode } from './run.js';
export { VERSION } from './version.js';
