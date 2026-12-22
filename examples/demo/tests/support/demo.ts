import type { TestInfo } from '@playwright/test';

/**
 * Fixture mode (TESTDRIFT_FIXTURE_MODE=1) turns on deliberate faults so the
 * suite produces the reports in fixtures/reports. TESTDRIFT_FAULTS narrows the
 * set (comma-separated; default: all). In default mode every helper returns the
 * clean behaviour and the suite passes.
 */
export type Fault = 'flaky' | 'fail' | 'skip' | 'slow' | 'outage' | 'overlay' | 'shipping';

const ALL_FAULTS = 'flaky,fail,skip,slow';
const DEFAULT_SLOW_MS = 32_000;

const ENABLED_FAULTS: ReadonlySet<string> =
  process.env.TESTDRIFT_FIXTURE_MODE === '1'
    ? new Set(
        (process.env.TESTDRIFT_FAULTS ?? ALL_FAULTS)
          .split(',')
          .map((fault) => fault.trim())
          .filter((fault) => fault !== ''),
      )
    : new Set();

export function faultEnabled(fault: Fault): boolean {
  return ENABLED_FAULTS.has(fault);
}

/** How long a slow page takes in fixture mode (TESTDRIFT_SLOW_MS, default 32 s). */
function slowDelayMs(): number {
  const value = Number(process.env.TESTDRIFT_SLOW_MS ?? DEFAULT_SLOW_MS);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_SLOW_MS;
}

/** Appends `delay` to a page path when the `slow` fault is on. */
export function maybeSlow(path: string): string {
  if (!faultEnabled('slow')) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}delay=${String(slowDelayMs())}`;
}

/** Cart page; with the `flaky` fault, the first attempt sees a stale price cache. */
export function cartPath(testInfo: TestInfo): string {
  return faultEnabled('flaky') && testInfo.retry === 0 ? '/cart.html?stale=1' : '/cart.html';
}

/** Cart page; with the `overlay` fault, a banner covers the products on small screens. */
export function browseCartPath(): string {
  return faultEnabled('overlay') ? '/cart.html?overlay=1' : '/cart.html';
}

/** Catalog page; with the `outage` fault, the product service is down and the list stays empty. */
export function catalogPath(query = ''): string {
  const parameters = [query, faultEnabled('outage') ? 'outage=1' : ''].filter((part) => part !== '').join('&');
  return parameters === '' ? '/catalog.html' : `/catalog.html?${parameters}`;
}

/** Checkout page; with the `shipping` fault, the total leaves out express shipping. */
export function shippingPath(): string {
  return faultEnabled('shipping') ? '/checkout.html?shipping=lost' : '/checkout.html';
}

/** Checkout page; with the `fail` fault, the order service always fails. */
export function checkoutPath(): string {
  return faultEnabled('fail') ? '/checkout.html?broken=1' : '/checkout.html';
}

/** With the `skip` fault, skips the running test without giving a reason. */
export function skipWithoutReasonInFixtureMode(testInfo: TestInfo): void {
  testInfo.skip(faultEnabled('skip'));
}
