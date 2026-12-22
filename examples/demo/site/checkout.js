// @ts-check
import { byId, formatAmount } from './products.js';

const ITEMS_TOTAL = 4000;
const SHIPPING = new Map([
  ['standard', 0],
  ['express', 990],
]);
/** In fixture mode, `?broken=1` simulates a failing order service. */
const broken = new URLSearchParams(window.location.search).get('broken') === '1';

/** In fixture mode, `?shipping=lost` simulates a total that ignores the shipping cost. */
const shippingLost = new URLSearchParams(window.location.search).get('shipping') === 'lost';

const form = byId('checkout-form', HTMLFormElement);
const confirmation = byId('confirmation', HTMLElement);
const failure = byId('failure', HTMLParagraphElement);

/**
 * @param {string} testId
 * @returns {HTMLElement}
 */
function output(testId) {
  const element = document.querySelector(`[data-testid="${testId}"]`);
  if (!(element instanceof HTMLElement)) throw new Error(`Missing ${testId}`);
  return element;
}

function selectedShipping() {
  const checked = form.querySelector('input[name="shipping"]:checked');
  return SHIPPING.get(checked instanceof HTMLInputElement ? checked.value : 'standard') ?? 0;
}

function renderTotals() {
  const shipping = selectedShipping();
  output('shipping-total').textContent = formatAmount(shipping);
  output('order-total').textContent = formatAmount(shippingLost ? ITEMS_TOTAL : ITEMS_TOTAL + shipping);
}

/**
 * Shows or hides a field error.
 * @param {string} id
 * @param {string} text empty to hide
 */
function setError(id, text) {
  const element = byId(id, HTMLParagraphElement);
  if (text !== '') element.textContent = text;
  element.hidden = text === '';
}

for (const radio of form.querySelectorAll('input[name="shipping"]')) {
  radio.addEventListener('change', renderTotals);
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = byId('name', HTMLInputElement).value.trim();
  const email = byId('email', HTMLInputElement).value.trim();
  const address = byId('address', HTMLTextAreaElement).value.trim();
  const terms = byId('terms', HTMLInputElement).checked;

  setError('name-error', name === '' ? 'Name is required.' : '');
  setError('email-error', email === '' ? 'Email is required.' : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'Enter a valid email address.');
  setError('address-error', address === '' ? 'Address is required.' : '');
  setError('terms-error', terms ? '' : 'Accept the terms to continue.');

  const valid = form.querySelectorAll('.error:not([hidden])').length === 0;
  if (!valid) return;
  if (broken) {
    failure.hidden = false;
    return;
  }
  form.hidden = true;
  confirmation.hidden = false;
});

renderTotals();
