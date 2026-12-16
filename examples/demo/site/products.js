// @ts-check
/** @typedef {{ id: string, name: string, category: string, price: number, inStock: boolean }} Product */

/** Synthetic catalog shared by the demo pages. Prices are in hundredths. */
export const PRODUCTS = Object.freeze([
  { id: 'notebook', name: 'Linen Notebook', category: 'Stationery', price: 1200, inStock: true },
  { id: 'pen', name: 'Steel Fountain Pen', category: 'Stationery', price: 3400, inStock: true },
  { id: 'lamp', name: 'Brass Desk Lamp', category: 'Lighting', price: 8900, inStock: false },
  { id: 'bulb', name: 'Warm LED Bulb', category: 'Lighting', price: 650, inStock: true },
  { id: 'mug', name: 'Stoneware Mug', category: 'Kitchen', price: 1500, inStock: true },
  { id: 'kettle', name: 'Copper Kettle', category: 'Kitchen', price: 5600, inStock: true },
]);

/**
 * Formats a price in hundredths as a plain decimal, for example 1200 -> "12.00".
 * @param {number} hundredths
 */
export function formatAmount(hundredths) {
  return (hundredths / 100).toFixed(2);
}

/**
 * Returns the element with the given id or throws.
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
export function byId(id, type) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`Missing #${id}`);
  return element;
}
