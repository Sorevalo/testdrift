// Page entry. Holds no analysis logic: reports, policies, and specs go to the
// Worker, which runs packages/core and answers with data that is ready to show.
import { AnalyzerClient } from './client.js';
import { wireCopyButtons } from './copy.js';
import { byId } from './dom.js';
import { wirePageDrop } from './files.js';
import { initNavigation } from './navigation.js';
import { PolicyEditor } from './policy-editor.js';
import { ReportPage } from './report-page.js';
import { SpecScan } from './spec-scan.js';
import { initThemeSwitch } from './theme.js';

initThemeSwitch(document.documentElement, byId('theme-switch', HTMLButtonElement));
wireCopyButtons(byId('start', HTMLElement));

const client = new AnalyzerClient(new Worker(new URL('./worker/worker.ts', import.meta.url), { type: 'module' }));

const policy: PolicyEditor = new PolicyEditor(client, () => {
  report.judge();
});
const report: ReportPage = new ReportPage({
  client,
  policyText: () => policy.policyText,
  policyName: () => policy.name,
  openPolicy: () => {
    policy.open();
  },
});
new SpecScan(client);

initNavigation({
  links: [...document.querySelectorAll<HTMLAnchorElement>('.site-nav a[data-view]')],
  panels: { report: byId('panel-report', HTMLElement), 'spec-scan': byId('panel-spec', HTMLElement) },
  reportAddress: () => report.address,
});

wirePageDrop(byId('drop-overlay', HTMLElement), (target, files) => {
  // A report dropped on Spec Scan is still a report.
  if (byId('panel-report', HTMLElement).hidden) location.hash = '#/overview';
  if (target === 'baseline') report.setBaseline(files);
  else if (target === 'history') report.addHistory(files);
  else report.open(files);
});

report.openSample('broken');
