// @ts-check
import { PRODUCTS, byId, formatAmount } from './products.js';

/** Discount codes and their percentage. */
const CODES = new Map([['SAVE10', 10]]);
/** In fixture mode, `?stale=1` simulates a stale price cache: the total ignores the discount. */
const stale = new URLSearchParams(window.location.search).get('stale') === '1';

/** In fixture mode, `?overlay=1` shows a banner that covers the page on small screens. */
byId('banner', HTMLElement).hidden = new URLSearchParams(window.location.search).get('overlay') !== '1';

/** @type {Map<string, number>} product id -> quantity */
const quantities = new Map();
let discountPercent = 0;

const rows = byId('rows', HTMLTableSectionElement);
const table = byId('items', HTMLTableElement);
const empty = byId('empty', HTMLParagraphElement);
const form = byId('discount-form', HTMLFormElement);
const codeInput = byId('code', HTMLInputElement);
const message = byId('discount-message', HTMLParagraphElement);

/**
 * @param {string} testId
 * @returns {HTMLElement}
 */
function output(testId) {
  const element = document.querySelector(`[data-testid="${testId}"]`);
  if (!(element instanceof HTMLElement)) throw new Error(`Missing ${testId}`);
  return element;
}

function render() {
  let subtotal = 0;
  rows.replaceChildren(
    ...[...quantities].map(([id, quantity]) => {
      const product = PRODUCTS.find((candidate) => candidate.id === id);
      if (!product) throw new Error(`Unknown product ${id}`);
      subtotal += product.price * quantity;

      const row = document.createElement('tr');
      const name = document.createElement('td');
      name.textContent = product.name;

      const quantityCell = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '1';
      input.value = String(quantity);
      input.setAttribute('aria-label', `Quantity for ${product.name}`);
      input.addEventListener('change', () => {
        const next = Number(input.value);
        quantities.set(id, Number.isInteger(next) && next > 0 ? next : 1);
        render();
      });
      quantityCell.append(input);

      const lineTotal = document.createElement('td');
      lineTotal.textContent = formatAmount(product.price * quantity);

      const actions = document.createElement('td');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${product.name}`);
      remove.addEventListener('click', () => {
        quantities.delete(id);
        render();
      });
      actions.append(remove);

      row.append(name, quantityCell, lineTotal, actions);
      return row;
    }),
  );

  const discount = Math.round((subtotal * discountPercent) / 100);
  table.hidden = quantities.size === 0;
  empty.hidden = quantities.size > 0;
  output('subtotal').textContent = formatAmount(subtotal);
  output('discount').textContent = formatAmount(discount);
  output('total').textContent = formatAmount(stale ? subtotal : subtotal - discount);
}

for (const button of document.querySelectorAll('button[data-add]')) {
  button.addEventListener('click', () => {
    const id = button.getAttribute('data-add') ?? '';
    quantities.set(id, (quantities.get(id) ?? 0) + 1);
    render();
  });
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const code = codeInput.value.trim().toUpperCase();
  const percent = CODES.get(code);
  if (percent === undefined) {
    discountPercent = 0;
    message.textContent = 'Unknown discount code.';
  } else {
    discountPercent = percent;
    message.textContent = `Discount ${code} applied.`;
  }
  render();
});

render();
