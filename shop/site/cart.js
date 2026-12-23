import { MUG, SHIPPING, items, total } from '/total.js';

const show = () => {
  document.querySelector('#items').replaceChildren(
    ...Array.from({ length: items() }, () => Object.assign(document.createElement('li'), { textContent: `Mug ${MUG.toFixed(2)}` })),
  );
  document.querySelector('[data-testid="shipping"]').textContent = SHIPPING.toFixed(2);
  document.querySelector('[data-testid="total"]').textContent = total();
};
document.querySelector('#add').addEventListener('click', () => {
  sessionStorage.setItem('mugs', String(items() + 1));
  show();
});
show();
