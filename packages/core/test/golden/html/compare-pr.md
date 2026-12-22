## TestDrift verdict: PASS

All 24 tests passed in 4.4 s. No policy rule triggered.

### Numbers

| Metric | Value |
| --- | --- |
| Tests | 25 (24 executed, 1 skipped) |
| Passed · failed · flaky in this run | 24 · 0 · 0 |
| Skipped without reason | 0 |
| Retried | 0 (0.0% of executed) |
| P50 · P95 latency (last attempt) | 160 ms · 2.7 s |
| CI time (all attempts) | 9.1 s |
| Wall time | 4.4 s |
| Worker restarts (usually after failures) | n/a (not recorded in HTML reports) |

### Slow outliers (informational)

Slower than 3 × the median of their file and than 2 s.

- account.spec.ts › account › lists the recent orders \[chromium\]: 2.7 s (file median 287 ms)
- catalog.spec.ts › catalog › finds products by name \[chromium\]: 2.7 s (file median 129 ms)

---

_TestDrift: single-run signals come from one report, which cannot measure a historical flake rate._
