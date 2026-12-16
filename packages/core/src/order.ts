/**
 * Compares two strings by UTF-16 code units, independent of locale.
 * @returns negative, zero, or positive
 */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Compares two numbers in ascending order. */
export function compareNumbers(a: number, b: number): number {
  return a - b;
}
