// The sample specs of the Spec Scan tab, bundled as text and never fetched.
// They live in fixtures/specs/, where a test lints them with the ESLint plugin
// (authoritative) and checks what Spec Scan Lite finds in them.
import clean from '../../../fixtures/specs/clean.spec.ts?raw';
import problematic from '../../../fixtures/specs/problematic.spec.ts?raw';

export const SPEC_SAMPLE_NAMES = ['problematic', 'clean'] as const;
export type SpecSampleName = (typeof SPEC_SAMPLE_NAMES)[number];

export function isSpecSampleName(value: unknown): value is SpecSampleName {
  return typeof value === 'string' && (SPEC_SAMPLE_NAMES as readonly string[]).includes(value);
}

export const SPEC_SAMPLES: Readonly<Record<SpecSampleName, string>> = { problematic, clean };
