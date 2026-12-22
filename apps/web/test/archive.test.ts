// ZIP files of CI artifacts: every way in which common tools write them, and
// damage that must end in a message and not in a wrong report.
import { describe, expect, it } from 'vitest';
import { readArchive } from '../src/worker/archive.js';
import { InputProblem } from '../src/worker/problem.js';
import { zipOf, type ZipEntryInput } from './zip.js';

const TEXT = 'report '.repeat(500);
const ENTRIES: readonly ZipEntryInput[] = [
  { path: 'playwright-report/' },
  { path: 'playwright-report/index.html', content: TEXT },
  { path: 'playwright-report/data/čšž.txt', content: 'ü', stored: true },
];

async function contents(bytes: Uint8Array<ArrayBuffer>): Promise<Record<string, string>> {
  const entries = await readArchive(new Blob([bytes]), 'artifact.zip');
  return Object.fromEntries(await Promise.all(entries.map(async (entry) => [entry.path, await (await entry.read()).text()] as const)));
}

const EXPECTED = { 'playwright-report/index.html': TEXT, 'playwright-report/data/čšž.txt': 'ü' };

describe('ZIP files of CI artifacts', () => {
  it('reads packed and stored files and leaves out folders', async () => {
    expect(await contents(zipOf(ENTRIES))).toEqual(EXPECTED);
  });

  it('reads files whose sizes follow the data, as GitHub writes them', async () => {
    expect(await contents(zipOf(ENTRIES.map((entry) => ({ ...entry, streamed: true }))))).toEqual(EXPECTED);
  });

  it('reads ZIP64 directories', async () => {
    expect(await contents(zipOf(ENTRIES, { wide: true }))).toEqual(EXPECTED);
  });

  it('finds the end behind a comment, even one that looks like an end itself', async () => {
    expect(await contents(zipOf(ENTRIES, { comment: `made by CI PK\u0005\u0006 ${'x'.repeat(300)}` }))).toEqual(EXPECTED);
  });

  it('turns Windows separators into slashes', async () => {
    expect(Object.keys(await contents(zipOf([{ path: 'report\\data\\a.txt', content: 'a' }])))).toEqual(['report/data/a.txt']);
  });

  it('reads an empty archive', async () => {
    expect(await readArchive(new Blob([zipOf([])]), 'artifact.zip')).toEqual([]);
  });

  it.each([
    ['a file that is no archive', new Uint8Array(500)],
    ['an empty file', new Uint8Array()],
    ['a download that stopped', zipOf(ENTRIES).slice(0, 200)],
    ['a missing beginning', zipOf(ENTRIES).slice(200)],
  ])('rejects %s with advice', async (_name, bytes) => {
    await expect(readArchive(new Blob([bytes]), 'artifact.zip')).rejects.toThrow(new InputProblem('artifact.zip is not a complete ZIP file. Download it again.'));
  });

  it('rejects password protection and unknown compression by name', async () => {
    await expect(contents(zipOf([{ path: 'a', content: 'a', flags: 0x801 }]))).rejects.toThrow('artifact.zip is protected with a password. Unpack it first, then open the folder.');
    await expect(contents(zipOf([{ path: 'a', content: 'a', method: 93 }]))).rejects.toThrow('artifact.zip uses an uncommon kind of compression.');
  });

  it('stops when a file unpacks to more, or to less, than the directory says', async () => {
    const bytes = zipOf([{ path: 'a.txt', content: TEXT }]);
    const sizeAt = Buffer.from(bytes).indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24;
    for (const size of [10, TEXT.length + 1]) {
      const changed = bytes.slice();
      new DataView(changed.buffer).setUint32(sizeAt, size, true);
      await expect(contents(changed)).rejects.toThrow('not a complete ZIP file');
    }
  });

  it('rejects damaged data', async () => {
    const bytes = zipOf([{ path: 'a.txt', content: TEXT }]);
    bytes.fill(0xff, 36, 60);
    await expect(contents(bytes)).rejects.toThrow('not a complete ZIP file');
  });

  it('never throws anything but an InputProblem for random damage', async () => {
    const original = zipOf(ENTRIES);
    let state = 7;
    const next = (limit: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return state % limit;
    };
    for (let round = 0; round < 300; round++) {
      const bytes = original.slice();
      for (let change = 0; change < 3; change++) bytes[next(bytes.length)] = next(256);
      try {
        await contents(bytes);
      } catch (error) {
        expect(error, `round ${String(round)}`).toBeInstanceOf(InputProblem);
      }
    }
  });
});
