## TestDrift verdict: WARN

0 FAIL rules and 1 WARN rule triggered.

| Metric | Value |
| --- | --- |
| Tests | 25 (24 executed, 1 skipped) |
| Passed · failed · flaky in this run | 24 · 0 · 0 |
| Skipped without reason | 0 |
| Retried | 0 (0.0% of executed) |
| P50 · P95 latency (last attempt) | 123 ms · 2.6 s |
| CI time (all attempts) | 8.3 s |
| Wall time | 4.0 s |
| Worker restarts (usually after failures) | 0 |

### Triggered rules

| Level | Rule | Observed | Threshold |
| --- | --- | --- | --- |
| WARN | `compare.warnOn.p95Regression` | 2.3 s | 1.0 s |

#### WARN · `compare.warnOn.p95Regression`

P95 latency grew from 287 ms to 2.6 s, by 2.3 s (+804.5%); allowed: 1.0 s and 20%.

- account.spec.ts › account › lists the recent orders \[chromium\]
- catalog.spec.ts › catalog › finds products by name \[chromium\]

### Compare with baseline

| Metric | Baseline | Current | Change |
| --- | --- | --- | --- |
| P95 latency (last attempt) | 287 ms | 2.6 s | +2.3 s (+804.5%) |

In both runs: 25 · added: 0 · removed: 0 · new failures: 0 · new flaky: 0

### Slow outliers (informational)

Slower than 3 × the median of their file and than 2 s.

- account.spec.ts › account › lists the recent orders \[chromium\]: 2.7 s (file median 269 ms)
- catalog.spec.ts › catalog › finds products by name \[chromium\]: 2.6 s (file median 89 ms)

---

_TestDrift: single-run signals come from one report, which cannot measure a historical flake rate._
