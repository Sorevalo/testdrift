## TestDrift verdict: FAIL

1 of 23 tests failed. 1 more passed only on a retry. 1 is skipped without a reason.

### The problem to fix

1. **toBeVisible failed** (1 test)
   - checkout.spec.ts › checkout › confirms the order after a valid submission \[chromium\]

Run the failed tests again:

```sh
npx playwright test checkout.spec.ts:28 --project=chromium
```

### Passed only on a retry

1. **toHaveText failed** (1 test)
   - cart.spec.ts › cart › applies a discount code to the total \[chromium\]

### Skipped without a reason

- home.spec.ts › home page › explains in the footer that the data is synthetic \[chromium\]

### Policy

| Level | Finding | Rule |
| --- | --- | --- |
| FAIL | 1 test failed (allowed: 0). | `failOn.failedTests` |
| FAIL | 1 test skipped without a reason (allowed: 0). | `failOn.skippedWithoutReason` |
| WARN | 1 test flaky in this run (allowed: 0). | `warnOn.flakyTests` |
| WARN | 8.7% of executed tests were retried (2 of 23; allowed: 5.0%). | `warnOn.retriedShare` |

### Numbers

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

---

_TestDrift: single-run signals come from one report, which cannot measure a historical flake rate._
