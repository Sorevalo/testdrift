// Page entry. Holds no analysis logic: reports, policies, and specs go to the
// Worker, which runs packages/core and answers with ready-to-render views.
import { AnalyzerClient } from './client.js';
import { CompareRuns } from './compare.js';
import { byId } from './dom.js';
import { PolicyEditor } from './policy-editor.js';
import { SingleRun } from './single.js';
import { SpecScan } from './spec-scan.js';
import { initTabs } from './tabs.js';
import { initThemeSwitch } from './theme.js';

const INITIAL_SAMPLE = 'flaky';

initThemeSwitch(document.documentElement, byId('theme-switch', HTMLButtonElement));

// One policy editor serves the Single run and Compare tabs: it moves into the
// policy slot of whichever of them is shown.
const policyCard = byId('policy-card', HTMLElement);
initTabs(byId('mode-tabs', HTMLElement), (panel) => {
  const slot = panel.querySelector('[data-policy-slot]');
  if (slot !== null && policyCard.parentElement !== slot) slot.append(policyCard);
});

const client = new AnalyzerClient(new Worker(new URL('./worker/worker.ts', import.meta.url), { type: 'module' }));

const policyText = (): string | null => policy.policyText;
const single = new SingleRun(client.sender('single'), policyText);
const compare = new CompareRuns(client.sender('compare'), policyText);
const spec = new SpecScan(client.sender('spec'));
const policy = new PolicyEditor(client.sender('policy'), () => {
  single.rerun();
  compare.rerun();
});

client.on('single', (response) => {
  single.handle(response);
});
client.on('compare', (response) => {
  compare.handle(response);
});
client.on('spec', (response) => {
  spec.handle(response);
});
client.on('policy', (response) => {
  policy.handle(response);
});

single.analyze({ kind: 'sample', sample: INITIAL_SAMPLE });
