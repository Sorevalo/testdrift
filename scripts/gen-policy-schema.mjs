#!/usr/bin/env node
// @ts-check
/**
 * gen-policy-schema: writes testdrift.policy.schema.json at the repository
 * root from POLICY_SCHEMA in packages/core (build core first). A core test
 * fails when the committed file and POLICY_SCHEMA differ.
 *
 * Usage: npm run build && node scripts/gen-policy-schema.mjs
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { REPO_ROOT } from './lib/workspace.mjs';

const { POLICY_SCHEMA } = await import('../packages/core/dist/index.js');
const target = path.join(REPO_ROOT, 'testdrift.policy.schema.json');
await writeFile(target, `${JSON.stringify(POLICY_SCHEMA, null, 2)}\n`);
console.log(`Wrote ${path.relative(REPO_ROOT, target)}`);
