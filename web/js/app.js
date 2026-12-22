import { h, fill, get, api, state, confirmBox } from './core.js';
import { opPage, SECTION } from './lists.js';
import { sales, returns } from './sales.js';
import { products, stock, purchases } from './goods.js';
import { customers, suppliers } from './people.js';
import { home, finance, reports, settings, rateForm, backupsCard } from './money.js';

const PATHS = {
  home: 'M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10', sales: 'M3 4h3l2.5 11h9L20 7H7M10 20a1 1 0 1 1-2 0 1 1 0 0 1 2 0M18 20a1 1 0 1 1-2 0 1 1 0 0 1 2 0', products: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M12 3v5.500M12 15.500V21M3 12h5.500M15.500 12H21',
  stock: 'M3 9 12 4l9 5v11H3zM7 20v-8h10v8M7 16h10', purchases: 'M2 6h11v10H2zM13 9h4l4 4v3h-8M8 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0M19 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0', customers: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c0-5 3.500-7 8-7s8 2 8 7',
  suppliers: 'M4 21V6l8-3v18M12 9h8v12M2 21h20M7 9h2M7 13h2M7 17h2M15 13h2M15 17h2', finance: 'M3 7h18v12H3zM3 7l12-4v4M16 13h2', reports: 'M4 20h17M6 20v-7h3v7M11 20V5h3v15M16 20v-10h3v10', settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4M9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4', returns: 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12h-3' };
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', PATHS[name]); s.append(p);
  return s;
}
const NAV = [['home', 'Главная'], ['sales', 'Продажи'], ['products', 'Товары'], ['stock', 'Склад'], ['purchases', 'Закупки'], ['customers', 'Покупатели'], ['suppliers', 'Поставщики'], ['finance', 'Финансы'], ['reports', 'Отчёты'], ['settings', 'Настройки']];
const PAGES = { home: () => home(icon), sales, returns, products, stock, purchases, customers, suppliers, finance, reports, settings, op: (id) => opPage(Number(id)) };
const main = document.getElementById('main'), nav = document.getElementById('nav');
const links = Object.fromEntries(NAV.map(([k, t]) => [k, h('a', { href: `#/${k}`, title: t, onclick: (e) => { if (location.hash === `#/${k}`) { e.preventDefault(); route(); } } }, icon(k), h('span', {}, t))]));
fill(nav, Object.values(links));

let token = 0, shown = location.hash;
async function route() {
  if (state.dirty && location.hash !== shown) {
    const want = location.hash;
    history.replaceState(null, '', shown || '#/home');
    if (!(await confirmBox('Уйти без сохранения?', 'Вы не закончили операцию. Введённые данные пропадут.', 'Уйти', { no: 'Остаться' }))) return;
    state.dirty = false; location.hash = want; return;
  }
  const my = ++token;
  state.dirty = false; shown = location.hash;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  document.querySelectorAll('.toast.e').forEach((t) => t.remove());
  const [name, ...args] = location.hash.replace(/^#\/?/, '').split('/');
  const key = PAGES[name] ? name : 'home';
  const mark = (k) => { for (const [n, a] of Object.entries(links)) { a.classList.toggle('on', n === k); if (n === k) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); } };
  if (key !== 'op') mark(key === 'returns' ? 'sales' : key);
  try {
    const page = await PAGES[key](...args);
    if (my !== token) return;
    if (key === 'op') { const type = page.dataset.type; if (SECTION[type]) mark(SECTION[type]); }
    fill(main, page); main.scrollTop = 0;
  } catch (e) {
    if (my === token) fill(main, h('h1', {}, 'Не получилось открыть страницу'), h('div', { class: 'err' }, e.message), h('button', { class: 'primary', onclick: route }, 'Повторить'));
  }
}
window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', (e) => { if (state.dirty) e.preventDefault(); });

async function start() {
  const { state: s } = await get('/api/health').catch(() => ({ state: 'starting' }));
  if (s === 'starting') { fill(main, h('p', {}, 'Highway запускается, подождите…')); setTimeout(start, 1000); return; }
  if (s === 'damaged') {
    nav.replaceChildren();
    fill(main, h('h1', {}, 'Нужно восстановить данные'), h('div', { class: 'note', style: 'margin-top:14px' }, h('p', { class: 'strong' }, 'Файл с данными повреждён. Такое бывает, если компьютер выключился неправильно или неисправен диск.'), 'Выберите самую свежую копию в списке ниже и нажмите «Восстановить». Повреждённый файл программа сохранит отдельно.'), backupsCard({ recovery: true }));
    return;
  }
  const b = await api('GET', '/api/bootstrap');
  state.settings = b.settings; state.version = b.version;
  // Программа всегда открывается с главной страницы.
  history.replaceState(null, '', '#/home'); shown = '#/home';
  await route();
  if (!b.settings.rateE2) { if (await rateForm(true)) route(); }
}
start().catch((e) => fill(main, h('div', { class: 'err' }, e.message), h('button', { onclick: () => location.reload() }, 'Повторить')));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
