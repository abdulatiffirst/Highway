// Общие кирпичики интерфейса: элементы, запросы к службе, деньги, даты, окна.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, val] of Object.entries(props || {})) {
    if (val === undefined || val === null || val === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), val);
    else if (k === 'class') el.className = val;
    else if (k in el && k !== 'list' && k !== 'form') el[k] = val;
    else el.setAttribute(k, val === true ? '' : val);
  }
  add(el, kids);
  return el;
}
function add(el, kids) { for (const k of kids.flat(9)) if (k !== null && k !== undefined && k !== false) el.append(k); }
export const fill = (el, ...kids) => { el.replaceChildren(); add(el, kids); return el; };

export const state = { settings: null, version: '', dirty: false };

// ---------- запросы ----------
export async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, { method, headers: { 'X-Highway': '1', ...(body && !(body instanceof Blob) && { 'Content-Type': 'application/json' }) }, body: body instanceof Blob ? body : body && JSON.stringify(body) });
  } catch { throw new Error('Нет связи с программой на этом компьютере. Подождите полминуты и повторите. Если не поможет, перезагрузите компьютер.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.code === 'damaged') { location.reload(); }
    throw Object.assign(new Error(data.error || 'Произошла ошибка. Повторите действие.'), data);
  }
  return data;
}
export const get = (u, params) => {
  const q = new URLSearchParams(Object.entries(params || {}).filter(([, x]) => x !== null && x !== undefined && x !== ''));
  return api('GET', q.size ? `${u}?${q}` : u);
};
export const uid = () => crypto.randomUUID();

// ---------- форматы ----------
const NB = '\u00a0';
const group = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, NB);
export const uzs = (n) => (n === null || n === undefined ? '—' : `${n < 0 ? '−' : ''}${group(Math.abs(n))}${NB}сум`);
export const usd = (c) => (c === null || c === undefined ? '—' : `${c < 0 ? '−' : ''}${group(Math.floor(Math.abs(c) / 100))},${String(Math.abs(c) % 100).padStart(2, '0')}${NB}$`);
export const cash = (n, cur) => (cur === 'USD' ? usd(n) : uzs(n));
export const rateText = (r) => (r ? `${group(Math.floor(r / 100))}${r % 100 ? `,${String(r % 100).padStart(2, '0')}` : ''}${NB}сум` : 'не указан');
export const usdToUzs = (cents, rateE2) => Math.round((cents * rateE2) / 1e7) * 1000;
export const uzsToUsd = (sum, rateE2) => Math.round((sum * 10000) / rateE2);
export const round1000 = (n) => Math.round(n / 1000) * 1000;
export const dt = (s) => (s ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}${NB}${s.slice(11, 16)}` : '—');
export const dday = (s) => `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const low = (s) => (s || '').toLocaleLowerCase('ru').replaceAll('ё', 'е');
// Поиск по словам в любом порядке: «мишлен 205» и «205 мишлен» дают одно и то же.
export const matches = (text, q) => { const t = low(text); return low(q).split(/\s+/).every((w) => t.includes(w)); };

export const CATS = { tire: 'Шины', battery: 'Аккумуляторы', oil: 'Масла' };
export const LOCS = { store: 'Магазин', warehouse: 'Склад' };
export const METHODS = { cash_uzs: 'Наличные UZS', cash_usd: 'Наличные USD', card: 'Банковская карта', transfer: 'Перевод на карту', debt: 'Долг в сумах', debt_usd: 'Долг в долларах' };
export const isDebt = (m) => m === 'debt' || m === 'debt_usd';
// только настоящие деньги, без долгов
export const MONEY = Object.fromEntries(Object.entries(METHODS).filter(([m]) => !isDebt(m)));
export const owes = (c) => c.debt > 0 || c.debtUsd > 0;
export const debtText = (c) => [c.debt > 0 && uzs(c.debt), c.debtUsd > 0 && usd(c.debtUsd)].filter(Boolean).join(' + ') || 'нет';
export const TYPES = { sale: 'Продажа', purchase: 'Закупка', expense: 'Расход', return: 'Возврат', payment: 'Оплата долга', transfer: 'Перемещение', exchange: 'Обмен валюты', income: 'Внесение денег' };
export const curOf = (m) => (m === 'cash_usd' || m === 'debt_usd' ? 'USD' : 'UZS');

// ---------- сообщения и окна ----------
export function toast(text, kind = '') {
  const t = h('div', { class: `toast ${kind}`, role: 'alert', onclick: () => t.remove() }, text);
  const box = document.getElementById('toasts');
  if (!kind) box.querySelectorAll('.toast:not(.e):not(.w)').forEach((x) => x.remove());
  box.append(t);
  // поверх открытых окон
  try { box.popover = 'manual'; if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); } catch { /* старый браузер */ }
  setTimeout(() => { t.remove(); if (!box.childElementCount) try { box.hidePopover(); } catch { /* уже закрыто */ } }, kind ? 12000 : 5000);
}
export function dialog(title, build, { small } = {}) {
  return new Promise((resolve) => {
    let result = null;
    const d = h('dialog', { class: small ? 'small-d' : '' });
    const close = (x = null) => { result = x; d.close(); };
    d.addEventListener('close', () => { d.remove(); resolve(result); });
    add(d, [h('h2', {}, title), build(close)]);
    document.body.append(d);
    d.showModal();
  });
}
export const confirmBox = (title, text, yes, { danger = true, no = 'Отмена' } = {}) => dialog(title, (close) => [
  (Array.isArray(text) ? text : [text]).map((p) => (typeof p === 'string' ? h('p', {}, p) : p)),
  h('div', { class: 'foot' }, h('button', { autofocus: true, onclick: () => close(false) }, no), h('button', { class: `primary ${danger ? 'danger' : ''}`, onclick: () => close(true) }, yes)),
], { small: true });

// Кнопка действия: блокируется на время запроса, ошибка показывается рядом понятным текстом.
export function action(label, fn, { cls = 'primary', err } = {}) {
  const b = h('button', { type: 'button', class: cls, onclick: async () => {
    if (b.disabled) return;
    b.disabled = true;
    if (err) err.hidden = true;
    try { await fn(); } catch (e) {
      if (err) { err.textContent = e.message; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); } else toast(e.message, 'e');
    } finally { b.disabled = false; }
  } }, label);
  return b;
}
// Как только человек начал исправлять ввод, старая ошибка убирается.
document.addEventListener('input', () => document.querySelectorAll('.err[role=alert]').forEach((e) => { e.hidden = true; }));
export const errBox = () => h('div', { class: 'err', role: 'alert', hidden: true });
export const showWarnings = (r) => r.warnings?.forEach((w) => toast(w, 'w'));

// ---------- поля ----------
export const field = (label, control, { hint, wide } = {}) => h('label', { class: `f ${wide ? 'wide' : ''}` }, h('span', {}, label), control, hint && h('span', { class: 'hint' }, hint));
export const input = (props) => h('input', { type: 'text', autocomplete: 'off', ...props });
export function select(options, value, onchange, props) {
  const s = h('select', { ...props, onchange: () => onchange?.(s.value) }, options.map(([val, text]) => h('option', { value: val ?? '' }, text)));
  s.value = value ?? '';
  return s;
}
export function seg(options, value, onchange) {
  const box = h('div', { class: 'seg', role: 'group' });
  const draw = () => fill(box, options.map(([val, text]) => h('button', { type: 'button', class: val === value ? 'on' : '', 'aria-pressed': String(val === value), onclick: () => { if (val === value) return; value = val; draw(); onchange?.(val); } }, text)));
  draw();
  Object.defineProperty(box, 'value', { get: () => value });
  return box;
}
export function parseMoney(text, cur) {
  let s = String(text).replace(/[\s\u00a0]/g, '');
  if (!s) return null;
  const m = /^(.*)[.,](\d{0,2})$/.exec(s);
  const whole = (m ? m[1] : s).replace(/[.,]/g, ''), frac = m ? m[2] : '';
  if (!/^\d*$/.test(whole) || !/\d/.test(whole + frac)) return NaN;
  return cur === 'USD' ? Number(whole || 0) * 100 + Number(frac.padEnd(2, '0')) : Number(whole || 0);
}
const plain = (n, cur) => (n === null || n === undefined ? '' : cur === 'USD' ? group(Math.floor(n / 100)) + (n % 100 ? `,${String(n % 100).padStart(2, '0')}` : '') : group(n));
// Поле суммы. el.money — целое число (сумы или центы), null если пусто, NaN если ошибка.
export function moneyInput(cur, value, onchange, { round = false, ...props } = {}) {
  const el = input({ class: 'num', inputMode: 'decimal', value: plain(value, cur), ...props });
  Object.defineProperty(el, 'money', { get: () => parseMoney(el.value, cur), set: (n) => { el.value = plain(n, cur); el.classList.remove('wrong'); } });
  el.addEventListener('input', () => {
    if (cur === 'UZS' && /^[\d\s\u00a0]*$/.test(el.value)) { // разделяем тысячи прямо при вводе, чтобы было видно нули
      const digits = el.value.slice(0, el.selectionStart).replace(/\D/g, '').length;
      el.value = plain(el.money, cur);
      let i = 0; for (let n = 0; i < el.value.length && n < digits; i++) if (/\d/.test(el.value[i])) n++;
      el.setSelectionRange(i, i);
    }
    el.classList.toggle('wrong', Number.isNaN(el.money));
    onchange?.(el.money);
  });
  el.addEventListener('blur', () => {
    let n = el.money;
    if (Number.isNaN(n) || n === null) return;
    if (round && cur === 'UZS' && n !== round1000(n)) { n = round1000(n); toast('Сумма округлена до 1 000 сум.'); }
    el.money = n; onchange?.(n);
  });
  return el;
}
export function intInput(value, onchange, props) {
  const el = input({ class: 'num', inputMode: 'numeric', value: value ?? '', ...props });
  Object.defineProperty(el, 'int', { get: () => (el.value.trim() === '' ? null : /^\d+$/.test(el.value.trim()) ? Number(el.value) : NaN) });
  el.addEventListener('input', () => { el.classList.toggle('wrong', Number.isNaN(el.int)); onchange?.(el.int); });
  return el;
}
export function qtyInput(value, onchange) {
  const el = intInput(value, onchange, { 'aria-label': 'Количество' });
  const step = (d) => { el.value = Math.max(1, (el.int || 0) + d); el.classList.remove('wrong'); onchange(el.int); };
  return h('div', { class: 'qty' }, h('button', { type: 'button', 'aria-label': 'Меньше', onclick: () => step(-1) }, '−'), el, h('button', { type: 'button', 'aria-label': 'Больше', onclick: () => step(1) }, '+'));
}
// Свой выбор даты: стандартный показывает английский формат, если браузер не русский.
const MON = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
export function dateInput(value = '', onchange, { label = 'Дата' } = {}) {
  const toText = (s) => (s ? dday(s) : '');
  const parse = (t) => {
    const m = /^\s*(\d{1,2})[.,/ -](\d{1,2})[.,/ -](\d{4})\s*$/.exec(t) || /^\s*(\d\d)(\d\d)(\d{4})\s*$/.exec(t);
    if (!m) return null;
    const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    return d.getDate() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 ? today(d) : null;
  };
  const el = input({ placeholder: 'дд.мм.гггг', value: toText(value), inputMode: 'numeric', 'aria-label': label });
  const pop = h('div', { class: 'cal', hidden: true });
  const box = h('div', { class: 'date' }, el, h('button', { type: 'button', 'aria-label': 'Открыть календарь', title: 'Календарь', onclick: () => { if (pop.hidden) open(); else close(); } }, '📅'), pop);
  let view;
  const outside = (e) => { if (!box.contains(e.target)) close(); };
  const close = () => { pop.hidden = true; document.removeEventListener('pointerdown', outside); };
  const open = () => { view = value ? new Date(`${value}T12:00`) : new Date(); view.setDate(1); draw(); pop.hidden = false; document.addEventListener('pointerdown', outside); };
  const set = (v, tell = true) => { value = v; el.value = toText(v); el.classList.remove('wrong'); if (tell) onchange?.(v); };
  const draw = () => {
    const y = view.getFullYear(), m = view.getMonth(), shift = (view.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate(), now = today();
    const nav = (d) => h('button', { type: 'button', class: 'slim', 'aria-label': d < 0 ? 'Предыдущий месяц' : 'Следующий месяц', onclick: () => { view = new Date(y, m + d, 1); draw(); } }, d < 0 ? '←' : '→');
    fill(pop, h('div', { class: 'cal-h' }, nav(-1), h('span', { class: 'strong' }, `${MON[m]} ${y}`), nav(1)), h('div', { class: 'cal-g' }, ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => h('span', {}, d)), Array.from({ length: shift }, () => h('span')),
      Array.from({ length: n }, (_, i) => { const s = today(new Date(y, m, i + 1)); return h('button', { type: 'button', class: `${s === value ? 'on' : ''} ${s === now ? 'now' : ''}`, onclick: () => { set(s); close(); } }, i + 1); })),
    h('div', { class: 'cal-h' }, h('button', { type: 'button', class: 'slim', onclick: () => { set(now); close(); } }, 'Сегодня'), h('button', { type: 'button', class: 'slim', onclick: () => { set(''); close(); } }, 'Очистить')));
  };
  el.addEventListener('change', (e) => { e.stopPropagation(); const v = el.value.trim() ? parse(el.value) : ''; if (v === null) { el.classList.add('wrong'); toast('Дата введена неверно. Пример: 05.03.2026', 'e'); } else set(v); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); e.stopPropagation(); close(); } });
  Object.defineProperty(box, 'value', { get: () => value, set: (v) => set(v, false) });
  Object.defineProperty(box, 'bad', { get: () => el.classList.contains('wrong') });
  return box;
}
// Дата по умолчанию — «сейчас». value === null означает: служба сама поставит текущее время.
export function whenInput(initial = null) {
  const box = h('div');
  const now = () => { const d = new Date(); return `${today(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  let edit = false, date, time, base;
  const start = () => { edit = true; base = initial ? initial.slice(0, 16) : now(); date = dateInput(base.slice(0, 10)); time = input({ value: base.slice(11), 'aria-label': 'Время', placeholder: 'чч:мм', style: 'width:84px;text-align:center' }); draw(); };
  const draw = () => fill(box, edit ? h('div', { class: 'row mid', style: 'flex-wrap:nowrap' }, date, time) : h('div', { class: 'row mid' }, h('span', {}, initial ? dt(initial) : 'Сейчас'), h('button', { type: 'button', class: 'slim', onclick: start }, 'Изменить дату')));
  draw();
  Object.defineProperty(box, 'value', { get: () => {
    if (!edit) return null;
    const m = /^\s*(\d{1,2})[:.,](\d\d)\s*$/.exec(time.value);
    if (!date.value || date.bad) throw new Error('Дата введена неверно. Пример: 05.03.2026');
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error('Время введено неверно. Пример: 14:30');
    const v = `${date.value}T${m[1].padStart(2, '0')}:${m[2]}`;
    return v === base ? null : v;
  } });
  return box;
}
export const dateField = (label, el) => h('div', { class: 'df' }, h('span', {}, label), el);
export const whenField = (w) => h('div', { class: 'f' }, h('span', { class: 'hint' }, 'Дата и время'), w);
// NaN из поля превращаем в понятную ошибку до отправки.
export function need(n, name) { if (Number.isNaN(n)) throw new Error(`Поле «${name}»: введите число.`); return n; }

export function table(cols, rows, { empty = 'Здесь пока ничего нет', onrow, sum } = {}) {
  if (!rows.length) return h('div', { class: 'scroll empty' }, empty);
  const cell = (c, r) => { const x = c.get(r); return h('td', { class: c.cls || '' }, x === null || x === undefined || x === '' ? '—' : x); };
  return h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.cls === 'n' ? 'n' : '' }, c.t)))),
    h('tbody', {}, rows.map((r) => h('tr', { class: onrow ? 'click' : '', onclick: onrow && ((e) => { if (!e.target.closest('button,a')) onrow(r); }) }, cols.map((c) => cell(c, r)))), sum && h('tr', { class: 'sum' }, sum.map((x, i) => h('td', { class: cols[i].cls || '' }, x))))));
}
export function debounce(fn, ms = 250) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export const head = (title, ...buttons) => h('div', { class: 'head' }, h('h1', {}, title), buttons);
export const link = (href, text, cls = '') => h('a', { class: `btn ${cls}`, href }, text);
export const facts = (...pairs) => h('dl', { class: 'facts' }, pairs.filter(Boolean).filter(([, x]) => x !== null && x !== undefined && x !== '').map(([k, x]) => [h('dt', {}, k), h('dd', {}, x)]));
export const steps = (names, cur) => h('div', { class: 'steps' }, names.map((n, i) => h('div', { class: i === cur ? 'on' : i < cur ? 'done' : '' }, `${i + 1}. ${n}`)));
export const go = (hash) => { state.dirty = false; if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash; };
