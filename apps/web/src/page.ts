// Entry of the static pages (Terms, Privacy, 404): only the Day / Night
// switch. These pages load no Worker and no analysis code.
import { byId } from './dom.js';
import { initThemeSwitch } from './theme.js';

initThemeSwitch(document.documentElement, byId('theme-switch', HTMLButtonElement));
