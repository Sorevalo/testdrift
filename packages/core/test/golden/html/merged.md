## TestDrift verdict: FAIL

2 FAIL rules and 2 WARN rules triggered.

| Metric | Value |
| --- | --- |
| Tests | 25 (23 executed, 2 skipped) |
| Passed · failed · flaky in this run | 21 · 1 · 1 |
| Skipped without reason | 1 |
| Retried | 2 (8.7% of executed) |
| P50 · P95 latency (last attempt) | 199 ms · 424 ms |
| CI time (all attempts) | 11.4 s |
| Wall time | 12.3 s |
| Worker restarts (usually after failures) | n/a (not recorded in HTML reports) |

### Triggered rules

| Level | Rule | Observed | Threshold |
| --- | --- | --- | --- |
| FAIL | `failOn.failedTests` | 1 | 0 |
| FAIL | `failOn.skippedWithoutReason` | 1 | 0 |
| WARN | `warnOn.flakyTests` | 1 | 0 |
| WARN | `warnOn.retriedShare` | 8.7% | 5.0% |

#### FAIL · `failOn.failedTests`

1 test failed (allowed: 0).

- checkout.spec.ts › checkout › confirms the order after a valid submission \[chromium\]

#### FAIL · `failOn.skippedWithoutReason`

1 test skipped without a reason (allowed: 0).

- home.spec.ts › home page › explains in the footer that the data is synthetic \[chromium\]

#### WARN · `warnOn.flakyTests`

1 test flaky in this run (allowed: 0).

- cart.spec.ts › cart › applies a discount code to the total \[chromium\]

#### WARN · `warnOn.retriedShare`

8.7% of executed tests were retried (2 of 23; allowed: 5.0%).

- cart.spec.ts › cart › applies a discount code to the total \[chromium\]
- checkout.spec.ts › checkout › confirms the order after a valid submission \[chromium\]

### Slow outliers (informational)

Slower than 3 × the median of their file and than 2 s.

- checkout.spec.ts › checkout › confirms the order after a valid submission \[chromium\]: 2.2 s (file median 269 ms)

---

_TestDrift: single-run signals come from one report, which cannot measure a historical flake rate._
