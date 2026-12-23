import { total } from '/total.js';

document.querySelector('[data-testid="total"]').textContent = total();
document.querySelector('#pay').addEventListener('click', () => {
  document.querySelector('[role="status"]').textContent = 'Paid. Thank you!';
});
