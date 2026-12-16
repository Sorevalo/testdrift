#!/usr/bin/env node
// The `testdrift` command. `testdrift check` is not implemented yet, so every
// invocation reports that and exits with the usage-error code 2.
process.stderr.write('testdrift: no commands are implemented yet.\n');
process.exitCode = 2;
