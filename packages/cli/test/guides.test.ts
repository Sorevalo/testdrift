// The commands that the pages of the site show (apps/web/guides, /reporter, and
// the start page) are commands that this CLI understands.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/args.js';

const WEB = new URL('../../../apps/web/', import.meta.url);
const PAGES = ['index.html', 'reporter.html', ...readdirSync(new URL('guides/', WEB)).map((name) => `guides/${name}`)];

/** Every `npx testdrift …` in the code of a page, as the arguments after the name. */
function commandsOf(name: string): string[] {
  const html = readFileSync(new URL(name, WEB), 'utf8');
  const code = [...html.matchAll(/<code>([\s\S]*?)<\/code>/g)].map((match) => match[1] ?? '').join('\n');
  return [...code.matchAll(/npx (?:--yes )?testdrift ([^\n<]+)/g)].map((match) => (match[1] ?? '').trim());
}

describe('the commands on the site', () => {
  it.each(PAGES)('%s', (name) => {
    for (const command of commandsOf(name)) expect(() => parseArgs(command.split(/\s+/)), command).not.toThrow();
  });

  it('are found', () => {
    expect(PAGES.flatMap(commandsOf)).toEqual(expect.arrayContaining(['report', 'report --single-file', 'report shards/*', 'check --strict', 'check --format github']));
  });
});
