## TestDrift verdict: WARN

0 FAIL rules and 1 WARN rule triggered.

| Metric | Value |
| --- | --- |
| Tests | 25 (24 executed, 1 skipped) |
| Passed · failed · flaky in this run | 24 · 0 · 0 |
| Skipped without reason | 0 |
| Retried | 0 (0.0% of executed) |
| P50 · P95 latency (last attempt) | 148 ms · 32.1 s |
| CI time (all attempts) | 1 min 8 s |
| Wall time | 33.7 s |
| Worker restarts (usually after failures) | 0 |

### Triggered rules

| Level | Rule | Observed | Threshold |
| --- | --- | --- | --- |
| WARN | `warnOn.p95DurationMs` | 32.1 s | 30.0 s |

#### WARN · `warnOn.p95DurationMs`

P95 latency is 32.1 s (allowed: 30.0 s).

- account.spec.ts › account › lists the recent orders \[chromium\]
- catalog.spec.ts › catalog › finds products by name \[chromium\]

### Slow outliers (informational)

Slower than 3 × the median of their file and than 2 s.

- account.spec.ts › account › lists the recent orders \[chromium\]: 32.2 s (file median 302 ms)
- catalog.spec.ts › catalog › finds products by name \[chromium\]: 32.1 s (file median 130 ms)

---

_TestDrift: single-run signals come from one report, which cannot measure a historical flake rate._
