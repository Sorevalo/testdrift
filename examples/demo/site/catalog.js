// @ts-check
import { PRODUCTS, byId, formatAmount } from './products.js';

const parameters = new URLSearchParams(window.location.search);
const query = (parameters.get('q') ?? '').trim().toLowerCase();
/** In fixture mode, `?outage=1` simulates a product service that is down. */
const outage = parameters.get('outage') === '1';
const category = byId('category', HTMLSelectElement);
const sort = byId('sort', HTMLSelectElement);
const summary = byId('summary', HTMLParagraphElement);
const list = byId('products', HTMLUListElement);

/** @type {Record<string, (a: import('./products.js').Product, b: import('./products.js').Product) => number>} */
const COMPARATORS = {
  name: (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  'price-asc': (a, b) => a.price - b.price || (a.name < b.name ? -1 : 1),
  'price-desc': (a, b) => b.price - a.price || (a.name < b.name ? -1 : 1),
};

function render() {
  if (outage) {
    summary.textContent = 'Products are not available right now.';
    return;
  }
  const comparator = COMPARATORS[sort.value] ?? COMPARATORS.name;
  const products = PRODUCTS.filter(
    (product) =>
      (category.value === '' || product.category === category.value) &&
      (query === '' || product.name.toLowerCase().includes(query)),
  ).sort(comparator);

  list.replaceChildren(
    ...products.map((product) => {
      const item = document.createElement('li');
      const name = document.createElement('h2');
      name.textContent = product.name;
      const price = document.createElement('p');
      price.textContent = formatAmount(product.price);
      item.append(name, price);
      if (!product.inStock) {
        const badge = document.createElement('p');
        badge.className = 'badge';
        badge.textContent = 'Out of stock';
        item.append(badge);
      }
      return item;
    }),
  );
  const noun = products.length === 1 ? 'product' : 'products';
  summary.textContent = query === '' ? `${String(products.length)} ${noun}` : `${String(products.length)} ${noun} match "${query}"`;
}

category.addEventListener('change', render);
sort.addEventListener('change', render);
render();
