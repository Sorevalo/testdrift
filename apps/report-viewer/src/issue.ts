// Texts a tester pastes elsewhere: a bug report for a tracker and a prompt
// for an AI assistant. Both are Markdown built from untrusted report text, so
// code fences are always longer than any run of backticks inside them.
import { rerunCommand, type AttemptView, type ErrorView, type ReportModel, type StepView, type TestDetails, type TestView } from '@sorevalo/testdrift-core';
import { duration } from './text.js';

const MAX_STEPS = 25;
const HOOKS = /^(?:Before|After) Hooks$|^Worker Cleanup$/;

// eslint-disable-next-line no-control-regex -- SGR sequences start with ESC.
const plain = (text: string): string => text.replace(/\u001b\[[0-9;]*m/g, '');

function longestTicks(text: string): number {
  return Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
}

export function fence(text: string, language = ''): string {
  const ticks = '`'.repeat(Math.max(3, longestTicks(text) + 1));
  return `${ticks}${language}\n${text.replace(/\n+$/, '')}\n${ticks}`;
}

export function code(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const ticks = '`'.repeat(longestTicks(line) + 1);
  return ticks.length === 1 ? `\`${line}\`` : `${ticks} ${line} ${ticks}`;
}

export function rerunText(tests: readonly TestView[]): string {
  return rerunCommand(tests.map((test) => ({ file: test.file, line: test.line, project: test.project })));
}

/** The attempt to talk about: the last one that did not pass, else the last one. */
export function mainAttempt(details: TestDetails): number {
  const failed = details.attempts.findLastIndex((attempt) => attempt.status !== 'passed' && attempt.status !== 'skipped');
  return failed === -1 ? Math.max(0, details.attempts.length - 1) : failed;
}

/** The test's own steps as a numbered list, without hooks. */
function stepLines(steps: readonly StepView[]): string[] {
  const own = steps.filter((step) => !HOOKS.test(step.title));
  const from = Math.max(0, own.length - MAX_STEPS);
  const lines = own.slice(from).map((step, index) => {
    const name = [step.title, step.subtitle].filter((part) => part !== null).join(' ');
    return `${String(from + index + 1)}. ${code(name)}${step.failed ? ' **failed here**' : ''}`;
  });
  return from > 0 ? [`(${String(from)} earlier steps left out)`, ...lines] : lines;
}

function placeOf(test: TestView): string {
  return `${test.file}${test.line === null ? '' : `:${String(test.line)}`}`;
}

function runLine(model: ReportModel): string {
  const { startText, branch, commit, buildUrl } = model.run;
  return [startText, branch === null ? null : `branch ${code(branch)}`, commit === null ? null : `commit ${code(commit)}`, buildUrl].filter((part) => part !== null).join(', ');
}

function errorText(error: ErrorView): string {
  const log = error.callLog.length === 0 ? '' : `\n\nCall log:\n${error.callLog.join('\n')}`;
  return `${plain(error.body)}${log}`;
}

function frameText(error: ErrorView): string {
  const width = Math.max(0, ...error.frame.map((line) => String(line.number ?? '').length));
  return error.frame.map((line) => `${line.marked ? '>' : ' '} ${String(line.number ?? '').padStart(width)} |${line.text}`).join('\n');
}

export function issueText(model: ReportModel, test: TestView, details: TestDetails, attemptIndex: number): string {
  const attempt: AttemptView | undefined = details.attempts[attemptIndex];
  const error = attempt?.errors[0];
  const twins = test.problem === null ? [] : (model.problems[test.problem]?.failed ?? []).filter((index) => model.tests[index]?.id !== test.id);
  const sections = [
    `## Test failure: ${test.title.replace(/[\r\n]+/g, ' ')}`,
    [
      `- **Test:** ${code(placeOf(test))}${test.project === '' ? '' : ` (${test.project})`}`,
      error?.location === null || error === undefined ? null : `- **Failing line:** ${code(error.location)}`,
      `- **Result:** ${test.status}, ${String(test.attempts)} ${test.attempts === 1 ? 'attempt' : 'attempts'}, ${duration(test.latencyMs)}`,
      runLine(model) === '' ? null : `- **Run:** ${runLine(model)}`,
      twins.length === 0 ? null : `- **Same problem in:** ${String(twins.length)} more ${twins.length === 1 ? 'test' : 'tests'}`,
    ]
      .filter((line) => line !== null)
      .join('\n'),
    error === undefined ? null : `**What happened**\n\n${fence(errorText(error), 'text')}`,
    error === undefined || error.frame.length === 0 ? null : `**Code**\n\n${fence(frameText(error), 'ts')}`,
    attempt === undefined || stepLines(attempt.steps).length === 0 ? null : `**Steps**\n\n${stepLines(attempt.steps).join('\n')}`,
    `**Run it again**\n\n${fence(rerunText([test]), 'bash')}`,
  ];
  return `${sections.filter((section) => section !== null).join('\n\n')}\n`;
}

/**
 * What the page held when the test failed, from the `error-context` file that
 * Playwright attaches: a section of its own, or, after a failed assertion,
 * the YAML block below the error.
 */
function pageSnapshot(context: string): string | null {
  const section = (title: string): string => new RegExp(`(?:^|\\n)# ${title}\\n+([\\s\\S]*?)(?=\\n# |$)`).exec(context)?.[1]?.trim() ?? '';
  const own = section('Page snapshot');
  return own === '' ? (/```yaml\n[\s\S]*?\n```/.exec(section('Error details'))?.[0] ?? null) : own;
}

/** A prompt with everything the report knows. */
export function promptText(model: ReportModel, test: TestView, details: TestDetails, attemptIndex: number): string {
  const context = details.attempts[attemptIndex]?.attachments.find((attachment) => attachment.name === 'error-context')?.text ?? null;
  const snapshot = context === null ? null : pageSnapshot(context);
  return [
    'A Playwright test fails. Find the most likely cause and suggest a fix. Say whether the test or the application is wrong, prefer web-first assertions, and do not add fixed waits.',
    issueText(model, test, details, attemptIndex).trimEnd(),
    ...(snapshot === null ? [] : [`**Page at the moment of the failure**\n\n${snapshot}`]),
  ].join('\n\n');
}
