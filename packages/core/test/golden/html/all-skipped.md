## TestDrift verdict: FAIL

2 FAIL rules and 0 WARN rules triggered.

| Metric | Value |
| --- | --- |
| Tests | 2 (0 executed, 2 skipped) |
| Passed · failed · flaky in this run | 0 · 0 · 0 |
| Skipped without reason | 1 |
| Retried | 0 (0.0% of executed) |
| P50 · P95 latency (last attempt) | n/a (needs at least 20 executed tests) |
| CI time (all attempts) | 184 ms |
| Wall time | 1.0 s |
| Worker restarts (usually after failures) | n/a (not recorded in HTML reports) |

### Triggered rules

| Level | Rule | Observed | Threshold |
| --- | --- | --- | --- |
| FAIL | `failOn.emptyRun` | yes | enabled |
| FAIL | `failOn.skippedWithoutReason` | 1 | 0 |

#### FAIL · `failOn.emptyRun`

All 2 tests were skipped; no test executed.

#### FAIL · `failOn.skippedWithoutReason`

1 test skipped without a reason (allowed: 0).

- home.spec.ts › home page › explains in the footer that the data is synthetic \[chromium\]

---

_TestDrift: single-run signals come from one report, which cannot measure a historical flake rate._
