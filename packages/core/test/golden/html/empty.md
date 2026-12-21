## TestDrift verdict: FAIL

1 FAIL rule and 0 WARN rules triggered.

| Metric | Value |
| --- | --- |
| Tests | 0 (0 executed, 0 skipped) |
| Passed · failed · flaky in this run | 0 · 0 · 0 |
| Skipped without reason | 0 |
| Retried | 0 (0.0% of executed) |
| P50 · P95 latency (last attempt) | n/a (needs at least 20 executed tests) |
| CI time (all attempts) | 0 ms |
| Wall time | 168 ms |
| Worker restarts (usually after failures) | n/a (not recorded in HTML reports) |

### Triggered rules

| Level | Rule | Observed | Threshold |
| --- | --- | --- | --- |
| FAIL | `failOn.emptyRun` | yes | enabled |

#### FAIL · `failOn.emptyRun`

The report contains no tests. Check the test filter (--grep, --project, shard) and the test directory.

---

_TestDrift: single-run signals come from one report, which cannot measure a historical flake rate._
