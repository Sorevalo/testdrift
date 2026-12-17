// Deterministic number formatting. Locale-dependent APIs are banned in core
// (AGENTS.md §7.4); Number.prototype.toFixed is defined by the language spec.

/** Formats milliseconds: `850 ms`, `2.6 s`, `3 min 5 s`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${String(Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const totalSeconds = Math.round(ms / 1000);
  return `${String(Math.floor(totalSeconds / 60))} min ${String(totalSeconds % 60)} s`;
}

/** Formats a share from 0 to 1 as a percentage with one decimal: `8.7%`. */
export function formatPercent(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

/** Formats a signed change in milliseconds: `+2.3 s`, `-850 ms`. */
export function formatSignedDuration(ms: number): string {
  return ms < 0 ? `-${formatDuration(-ms)}` : `+${formatDuration(ms)}`;
}

/** Formats a signed change in percent with one decimal: `+804.5%`, `-12.0%`. */
export function formatSignedPercent(pct: number): string {
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

/** Formats a nullable duration, `n/a` for null. */
export function formatOptionalDuration(ms: number | null): string {
  return ms === null ? 'n/a' : formatDuration(ms);
}
