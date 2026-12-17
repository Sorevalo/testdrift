// Policy editor in the browser: export is a real download of a valid v1 file
// under the production CSP, and import validates the file with core.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { POLICY_SCHEMA, parsePolicy } from '@sorevalo/testdrift-core';
import { REPORTS_DIR, chooseFile, expect, openAnalyzer, runCli, test } from './support/fixtures.js';

function jsonFile(name: string, value: unknown): { name: string; mimeType: string; buffer: Buffer } {
  return { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) };
}

test.describe('policy editor', { tag: '@smoke' }, () => {
  test('Export downloads a valid v1 policy file under the CSP', async ({ page }, testInfo) => {
    await openAnalyzer(page);
    await page.getByLabel('Retried share > (%)').fill('7');
    await expect(page.getByTestId('policy-source')).toHaveText('Edited policy.');

    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('testdrift.policy.json');
    expect(await download.failure()).toBeNull();

    const file = testInfo.outputPath('testdrift.policy.json');
    await download.saveAs(file);
    const text = readFileSync(file, 'utf8');
    const exported: unknown = JSON.parse(text);
    expect(exported).toMatchObject({ $schema: POLICY_SCHEMA['$id'], version: 1 });
    expect(parsePolicy(text).warnOn.retriedShare).toBe(0.07);
    // The CLI accepts the downloaded file (exit 2 would mean a policy error).
    expect(runCli(['check', '--report', path.join(REPORTS_DIR, 'healthy.json'), '--policy', file]).status).toBe(0);

    // And the page takes its own export back.
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByTestId('policy-source')).toHaveText('Built-in default policy.');
    await chooseFile(page, 'Import', file);
    await expect(page.getByTestId('policy-source')).toHaveText('Imported from testdrift.policy.json.');
    await expect(page.getByLabel('Retried share > (%)')).toHaveValue('7');
  });

  test('Import applies a valid policy to the verdict at once', async ({ page }) => {
    await openAnalyzer(page);
    await expect(page.getByTestId('verdict-badge')).toHaveText('FAIL');
    await chooseFile(
      page,
      'Import',
      jsonFile('team.json', {
        version: 1,
        failOn: { failedTests: 100, skippedWithoutReason: 100 },
        warnOn: { flakyTests: 100, retriedShare: 1 },
      }),
    );
    await expect(page.getByTestId('policy-source')).toHaveText('Imported from team.json.');
    await expect(page.getByLabel('Failed tests >')).toHaveValue('100');
    await expect(page.getByTestId('verdict-badge')).toHaveText('PASS');
  });

  test('Import of an invalid policy shows the error with its JSON path and keeps the policy', async ({ page }) => {
    await openAnalyzer(page);
    await chooseFile(page, 'Import', jsonFile('broken.json', { version: 1, warnOn: { retriedShare: 1.5 } }));
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Could not import this policy.');
    await expect(alert).toContainText('$.warnOn.retriedShare');
    await expect(alert).toContainText('The current policy is unchanged.');
    await expect(page.getByTestId('policy-source')).toHaveText('Built-in default policy.');
    await expect(page.getByTestId('verdict-badge')).toHaveText('FAIL');
  });

  test('an invalid edit marks the field and blocks Export', async ({ page }) => {
    await openAnalyzer(page);
    const downloads: string[] = [];
    page.on('download', (download) => {
      downloads.push(download.suggestedFilename());
    });
    const retried = page.getByLabel('Retried share > (%)');
    await retried.fill('150');
    await expect(retried).toHaveAttribute('aria-invalid', 'true');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Policy not applied.');
    await expect(alert).toContainText('$.warnOn.retriedShare');
    await page.getByRole('button', { name: 'Export' }).click();

    // The Worker answers in order: once the corrected export arrives, an
    // export of the invalid policy would already have arrived before it.
    await retried.fill('7');
    await expect(retried).not.toHaveAttribute('aria-invalid', 'true');
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export' }).click();
    await downloading;
    expect(downloads).toEqual(['testdrift.policy.json']);
  });
});
