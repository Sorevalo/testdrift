// @ts-check
import { byId } from './products.js';

/** The only valid demo credentials. */
const DEMO_USER = 'demo';
const DEMO_PASSWORD = 'demo-pass';

const form = byId('login-form', HTMLFormElement);
const username = byId('username', HTMLInputElement);
const password = byId('password', HTMLInputElement);
const showPassword = byId('show-password', HTMLInputElement);
const welcome = byId('welcome', HTMLParagraphElement);
const loginError = byId('login-error', HTMLParagraphElement);

showPassword.addEventListener('change', () => {
  password.type = showPassword.checked ? 'text' : 'password';
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const valid = username.value.trim() === DEMO_USER && password.value === DEMO_PASSWORD;
  loginError.hidden = valid;
  welcome.hidden = !valid;
  if (valid) welcome.textContent = `Welcome back, ${DEMO_USER}!`;
});
