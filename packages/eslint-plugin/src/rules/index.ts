import type { Rule } from 'eslint';
import { noModuleState } from './no-module-state.js';
import { noSleepBypass } from './no-sleep-bypass.js';
import { noTrivialAssertions } from './no-trivial-assertions.js';
import { serialNeedsReason } from './serial-needs-reason.js';

/** Names of the four TestDrift rules, without the `testdrift/` prefix. */
export type TestDriftRuleName = 'no-sleep-bypass' | 'no-module-state' | 'serial-needs-reason' | 'no-trivial-assertions';

/** The four TestDrift rules (AGENTS.md §5). */
export const rules: Readonly<Record<TestDriftRuleName, Rule.RuleModule>> = {
  'no-sleep-bypass': noSleepBypass,
  'no-module-state': noModuleState,
  'serial-needs-reason': serialNeedsReason,
  'no-trivial-assertions': noTrivialAssertions,
};
