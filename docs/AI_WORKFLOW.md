# AI Workflow

This page describes how AI assistance is used in this repository and how its output is reviewed. It lists only the tools and steps that are actually used here.

## Tool

- **Claude Code** (Anthropic's coding agent) writes most of the code, tests, and documentation, under the direction of the human author, Milan Ivanović.
- A **second, separate Claude Code session** is the author's review aid: the author uses it to check every phase (see step 5).
- [`AGENTS.md`](../AGENTS.md) is the agent's only instruction file. It holds the engineering rules for humans and agents alike; there is no tool-specific copy of it.

## How Work Is Done

1. **Small phases.** The work is split into phases with a fixed scope (for example: scaffold and pinning; the core and its fixtures; the ESLint plugin and its docs). The agent works on one phase at a time and does not start the next one on its own.
2. **Rules before code.** When a rule in `AGENTS.md` cannot be followed without a workaround, the agent stops and asks instead of improvising. Facts about third-party packages are read from the installed, pinned versions: for example, the option schema of every `eslint-plugin-playwright` rule that the presets configure was read from the installed package before it was configured.
3. **Local checks.** Before a phase ends, the agent runs the same checks as CI: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and the package checks (`publint`, `@arethetypeswrong/cli`, `npm pack --dry-run`). From the CLI phase on, it also runs the consumer smoke script on the Node.js versions installed locally and gates a fresh demo run with `testdrift check`; CI runs both on every pull request and on `main`. Since the web app exists, the Playwright end-to-end suite (`npm run e2e`) is part of these checks.
   - **Guides:** every command in a guide on the site was run in an empty project before it was written down, and the GitHub Actions workflows ran on GitHub, in [a draft pull request](https://github.com/Sorevalo/testdrift/pull/18) that was closed afterwards.
   - **Releases:** after a release, the agent installs the published packages from npm into an empty project and uses them.
4. **Stop and report.** At the end of each phase the agent stops and reports what it did, every point where it deviated from `AGENTS.md` or had to make a decision the standard does not fix, and what the author has to decide or do next.
5. **Human review.** The author reviews the diff and the report, checks the phase with a second, separate Claude Code session, and decides the open questions. The decisions are the author's, and the author can send the agent back to change anything. Changes land through pull requests: the agent opens one for work that the author has asked for, and only the author merges it, with green CI. One example: a dependency advisory that the agent explained and left open at a phase stop was resolved by the author's decision to add a documented security exception.
6. **Commits.** Commits are small, use Conventional Commits, and are authored with the author's GitHub no-reply address. CI on GitHub Actions runs the same checks again on every pull request and on `main`.

## Boundaries

- The agent does not merge, publish to npm, deploy, or change repository settings or visibility; those are the author's actions.
- Numbers in public documents (test counts, bundle sizes, benchmark results) come from measurements in this repository, not from estimates.
- All reports, specs, and demo tests are synthetic. No employer or client code, names, or data are used.

## What the Linter Adds

The ESLint rules in this repository target leaks that can appear in any Playwright suite and that AI-assisted code can introduce as well: fixed sleeps that get around `waitForTimeout` bans, state shared between tests, unexplained serial mode, and assertions that cannot fail. The [`fixtures/ai-bad-cases`](../fixtures/ai-bad-cases) directory collects such patterns, and the plugin's tests check that the presets report each of them.
