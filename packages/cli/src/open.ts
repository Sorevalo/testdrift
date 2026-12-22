// Opens a local file in the default browser. The only place in this package
// that starts another program, and only when the user asks with --open (or
// the reporter's `open` option). The path is passed as an argument, never
// through a shell.
import { spawn } from 'node:child_process';

export function openInBrowser(file: string): void {
  const [command, args]: [string, string[]] = process.platform === 'darwin' ? ['open', [file]] : process.platform === 'win32' ? ['explorer.exe', [file]] : ['xdg-open', [file]];
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  // No desktop, as on a CI runner: the printed path still tells where the report is.
  child.on('error', () => undefined);
  child.unref();
}
