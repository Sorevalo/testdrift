#!/usr/bin/env node
// @ts-check
/**
 * gen-policy-schema: writes testdrift.policy.schema.json from POLICY_SCHEMA in
 * packages/core (build core first) to the repository root, where the
 * `"$schema": "./testdrift.policy.schema.json"` example of AGENTS.md §7.3
 * points, and to packages/cli, which ships it in the npm package. A core test
 * fails when either file differs from POLICY_SCHEMA.
 *
 * Usage: npm run build && node scripts/gen-policy-schema.mjs
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { REPO_ROOT } from './lib/workspace.mjs';

/** Where the schema is written, relative to the repository root. */
const SCHEMA_TARGETS = Object.freeze(['testdrift.policy.schema.json', 'packages/cli/testdrift.policy.schema.json']);

const { POLICY_SCHEMA } = await import('../packages/core/dist/index.js');
const text = `${JSON.stringify(POLICY_SCHEMA, null, 2)}\n`;
for (const target of SCHEMA_TARGETS) {
  await writeFile(path.join(REPO_ROOT, target), text);
  console.log(`Wrote ${target}`);
}
