// Финансы, отчёты, настройки, главная.
import { h, fill, get, dateInput, api, dialog, table, field, input, select, seg, moneyInput, intInput, need, action, errBox, toast, head, link, go, uid, confirmBox, uzs, usd, cash, dt, dday, rateText, usdToUzs, uzsToUsd, round1000, MONEY, LOCS, curOf, state, today, whenInput, whenField, facts } from './core.js';
import { opsList } from './lists.js';
import { stockTable, movesList } from './goods.js';

const card = (t, x, cls = '', sub) => h('div', { class: `card ${cls}` }, t, h('b', { class: typeof x === 'string' && x.startsWith('−') ? 'bad' : '' }, x), sub && h('div', { class: 'small muted' }, sub));
const moneyCards = (m) => h('div', { class: 'money' }, card('Наличные UZS', uzs(m.balances.cash_uzs)), card('Наличные USD', usd(m.balances.cash_usd), '', `= ${uzs(m.usdInUzs)}`), card('Банковская карта', uzs(m.balances.card)), card('Перевод на карту', uzs(m.balances.transfer)),
  card('Всего денег', uzs(m.totalUzs), 'total', `доллары по текущему курсу ${rateText(m.rateE2)}`), card('Нам должны', m.debtsUsd ? (m.debtsUzs ? [h('div', {}, uzs(m.debtsUzs)), h('div', {}, usd(m.debtsUsd))] : usd(m.debtsUsd)) : uzs(m.debtsUzs), '', `${m.debtsUsd ? `вместе ${uzs(m.debtsTotalUzs)} по текущему курсу; ` : ''}не входит во «Всего денег»`));

export const rateForm = (first) => dialog(first ? 'Укажите курс доллара' : 'Изменить курс доллара', (close) => {
  const el = moneyInput('USD', state.settings.rateE2, null, { placeholder: '12 650' }), err = errBox();
  return [first && h('p', {}, 'Это нужно сделать один раз перед началом работы. Потом курс можно менять в любой момент.'), field('Сколько сумов стоит 1 доллар?', el), h('p', { class: 'hint', style: 'margin-top:10px' }, 'Новый курс действует только на новые операции. Прошлые продажи, закупки и отчёты не изменятся.'), err,
    h('div', { class: 'foot' }, h('button', { onclick: () => close() }, first ? 'Позже' : 'Отмена'), action('Сохранить курс', async () => {
      const n = need(el.money, 'Курс'); if (!n) throw new Error('Введите курс.');
      state.settings = await api('PUT', '/api/rate', { rateE2: n }); toast(`Курс сохранён: ${rateText(n)}`); close(true);
    }, { err }))];
}, { small: true });

function moneyForm(kind) {
  const out = kind === 'expense';
  return dialog(out ? 'Записать расход' : 'Внести деньги в кассу', (close) => {
    let cur = 'UZS', m;
    const err = errBox(), slot = h('div'), acc = h('div'), requestId = uid(), when = whenInput(), title = input({ maxLength: 100, placeholder: out ? 'Например: аренда' : 'Например: свои деньги' }), comment = input({ maxLength: 500 }), rate = moneyInput('USD', state.settings.rateE2), rateF = field('Курс доллара, сум', rate);
    let account;
    const draw = () => { const keep = null; m = moneyInput(cur, keep, null, { round: true }); fill(slot, field(cur === 'USD' ? 'Сумма, $' : 'Сумма, сум', m)); account = select(Object.entries(MONEY).filter(([k]) => curOf(k) === cur)); account.value = cur === 'USD' ? 'cash_usd' : 'cash_uzs'; fill(acc, field(out ? 'Чем оплачено' : 'Куда внести', account)); rateF.hidden = cur !== 'USD'; };
    draw();
    return [!out && h('p', { class: 'muted' }, 'Для денег, которые вы кладёте в кассу сами: начальный остаток, свои деньги. Это не считается выручкой.'),
      h('div', { class: 'grid2' }, h('div', { class: 'wide' }, seg([['UZS', 'Сумы'], ['USD', 'Доллары']], cur, (c) => { cur = c; draw(); })), slot, acc, rateF, field(out ? 'На что потрачено' : 'Откуда деньги', title), whenField(when), field('Комментарий (необязательно)', comment, { wide: true })), err,
      h('div', { class: 'foot' }, h('button', { onclick: () => close() }, 'Отмена'), action(out ? 'Записать расход' : 'Внести деньги', async () => {
        const amount = need(m.money, 'Сумма'); if (!amount) throw new Error('Введите сумму.');
        const r = await api('POST', out ? '/api/expenses' : '/api/incomes', { requestId, account: account.value, amount, rateE2: cur === 'USD' ? need(rate.money, 'Курс доллара') : null, title: title.value, comment: comment.value, occurredAt: when.value });
        toast(`${r.number}: записано ${cash(cur === 'USD' ? r.totalUsd : r.totalUzs, cur)}`); close(true);
      }, { err }))];
  });
}
const exchangeForm = () => dialog('Обмен валюты', (close) => {
  let from = 'USD', m;
  const err = errBox(), slot = h('div'), got = h('div', { class: 'bigsum' }), requestId = uid(), when = whenInput(), comment = input({ maxLength: 500 }), rate = moneyInput('USD', state.settings.rateE2, () => show());
  const show = () => { const a = m.money, r = rate.money; got.textContent = !a || !r ? '—' : from === 'USD' ? uzs(usdToUzs(a, r)) : usd(uzsToUsd(round1000(a), r)); };
  const draw = () => { m = moneyInput(from, null, show, { round: true }); fill(slot, field(from === 'USD' ? 'Сколько отдаём, $' : 'Сколько отдаём, сум', m)); show(); };
  draw();
  return [h('div', { class: 'grid2' }, h('div', { class: 'wide' }, seg([['USD', 'Меняем доллары на сумы'], ['UZS', 'Меняем сумы на доллары']], from, (x) => { from = x; draw(); })), slot, field('Курс обмена: сум за 1 $', rate), h('div', { class: 'wide' }, h('span', { class: 'hint' }, 'Получим'), got), whenField(when), field('Комментарий (необязательно)', comment)), err,
    h('div', { class: 'foot' }, h('button', { onclick: () => close() }, 'Отмена'), action('Обменять', async () => {
      const amount = need(m.money, 'Сколько отдаём'); if (!amount) throw new Error('Введите, сколько отдаём.');
      const r = await api('POST', '/api/exchanges', { requestId, from, amount, rateE2: need(rate.money, 'Курс'), occurredAt: when.value, comment: comment.value });
      toast(`Обмен ${r.number} записан`); close(true);
    }, { err }))];
});
export async function finance(a) {
  const m = await get('/api/money');
  const open = (f) => async () => { if (await f()) go('#/finance'); };
  if (a === 'expense') setTimeout(() => moneyForm('expense').then(() => go('#/finance')));
  return h('div', {}, head('Финансы', h('button', { class: 'primary', onclick: open(() => moneyForm('expense')) }, 'Записать расход'), h('button', { onclick: open(() => moneyForm('income')) }, 'Внести деньги'), h('button', { onclick: open(exchangeForm) }, 'Обменять валюту'), h('button', { onclick: open(rateForm) }, `Курс: ${rateText(m.rateE2)}`)),
    Object.values(m.balances).some((x) => x < 0) && h('div', { class: 'note' }, 'Один из остатков меньше нуля. Обычно это значит, что продажу удалили или изменили после того, как деньги были потрачены. Если деньги в кассе есть, нажмите «Внести деньги».'),
    moneyCards(m), h('h2', { style: 'margin-top:22px' }, 'История всех операций'), opsList({ type: true, method: true, search: 'Поиск: номер, товар, покупатель', empty: 'Операций пока нет' }));
}

// ---------- отчёты ----------
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const periodName = (k, r) => (k === 'day' ? dday(r.from) : k === 'week' ? `${dday(r.from)} — ${dday(r.to)}` : k === 'month' ? `${MONTHS[Number(r.from.slice(5, 7)) - 1]} ${r.from.slice(0, 4)}` : `${r.from.slice(0, 4)} год`);
function periodBar(onchange) {
  let kind = 'day', d = new Date();
  const name = h('span', { class: 'strong', style: 'min-width:210px;text-align:center' }), next = h('button', { onclick: () => move(1), 'aria-label': 'Следующий период' }, '→'), pick = dateInput(today(), (v) => { if (v) { d = new Date(`${v}T12:00`); fire(); } }, { label: 'Выбрать дату' });
  const move = (n) => { if (kind === 'day') d.setDate(d.getDate() + n); if (kind === 'week') d.setDate(d.getDate() + 7 * n); if (kind === 'month') d = new Date(d.getFullYear(), d.getMonth() + n, 1); if (kind === 'year') d = new Date(d.getFullYear() + n, 0, 1); fire(); };
  const fire = () => { pick.value = today(d); onchange(kind, today(d)); };
  const el = h('div', { class: 'row mid', style: 'margin-bottom:16px' }, seg([['day', 'День'], ['week', 'Неделя'], ['month', 'Месяц'], ['year', 'Год']], kind, (k) => { kind = k; d = new Date(); fire(); }), h('button', { onclick: () => move(-1), 'aria-label': 'Предыдущий период' }, '←'), name, next, pick);
  el.start = fire; el.label = (r) => { name.textContent = periodName(kind, r); next.disabled = r.to >= today(); };
  return el;
}
function finReport() {
  const out = h('div'); let t = 0;
  const bar = periodBar(async (period, date) => {
    const my = ++t;
    try {
      const r = await get('/api/reports/finance', { period, date }); if (my !== t) return;
      bar.label(r);
      const line = (name, x, o = {}) => h('tr', { class: o.sum ? 'sum' : '' }, h('td', {}, name, o.hint && h('div', { class: 'small muted' }, o.hint)), h('td', { class: `n ${x < 0 ? 'bad' : ''}` }, uzs(x)));
      const flow = Object.fromEntries(r.flows.map((f) => [f.account, f]));
      const now = r.to >= today();
      fill(out, h('div', { class: 'scroll narrow' }, h('table', {}, h('tbody', {}, line('Продажи', r.salesUzs), r.returnsUzs > 0 && line('Возвраты', -r.returnsUzs), r.returnsUzs > 0 && line('Продажи после возвратов', r.revenueUzs, { sum: true }), line('Себестоимость проданного', -r.cogsUzs, { hint: 'сколько мы сами заплатили за проданный товар' }), line('Валовая прибыль', r.grossUzs, { sum: true }),
        line('Расходы', -r.expensesUzs, { hint: r.expensesByCurrency.USD ? `${uzs(r.expensesByCurrency.UZS)} и ${usd(r.expensesByCurrency.USD)} по курсу на день расхода` : null }), line('Чистая прибыль', r.netUzs, { sum: true })))),
      h('h2', {}, now ? 'Деньги и долги сейчас' : `Деньги и долги на конец дня ${dday(r.to)}`), moneyCards(r.money),
      h('h2', {}, 'Движение денег за период'), h('div', { class: 'narrow' }, table([{ t: 'Способ', get: (x) => x[1] }, { t: 'Пришло', cls: 'n', get: ([k]) => cash(flow[k]?.income ?? 0, curOf(k)) }, { t: 'Ушло', cls: 'n', get: ([k]) => cash(flow[k]?.outcome ?? 0, curOf(k)) }], Object.entries(MONEY))),
      r.breakdown.length > 0 && [h('h2', {}, period === 'year' ? 'По месяцам' : 'По дням'), table([{ t: period === 'year' ? 'Месяц' : 'День', get: (x) => (period === 'year' ? MONTHS[Number(x.key.slice(5)) - 1] : dday(x.key)) }, { t: 'Продажи после возвратов', cls: 'n', get: (x) => uzs(x.revenueUzs) }, { t: 'Валовая прибыль', cls: 'n', get: (x) => uzs(x.grossUzs) }, { t: 'Расходы', cls: 'n', get: (x) => uzs(x.expensesUzs) }, { t: 'Чистая прибыль', cls: 'n', get: (x) => uzs(x.netUzs) }], r.breakdown)]);
    } catch (e) { fill(out, h('div', { class: 'err' }, e.message)); }
  });
  bar.start();
  return [bar, out];
}
function soldReport() {
  const out = h('div'); let location = '', last, t = 0;
  const load = async (period, date) => {
    last = [period, date]; const my = ++t;
    try {
      const r = await get('/api/reports/sold', { period, date, location }); if (my !== t) return;
      bar.label(r);
      fill(out, table([{ t: 'Товар', get: (x) => x.name }, { t: 'Продано', cls: 'n', get: (x) => x.sold }, { t: 'Возвращено', cls: 'n', get: (x) => x.returned || null }, { t: 'Выручка', cls: 'n', get: (x) => uzs(x.revenue) }, { t: 'Себестоимость', cls: 'n', get: (x) => uzs(x.cogsUzs) }, { t: 'Валовая прибыль', cls: 'n', get: (x) => uzs(x.grossUzs) }], r.rows, { empty: 'За этот период продаж нет', sum: ['Всего', r.total.sold, r.total.returned || '—', uzs(r.total.revenue), uzs(r.total.cogsUzs), uzs(r.total.grossUzs)] }));
    } catch (e) { fill(out, h('div', { class: 'err' }, e.message)); }
  };
  const bar = periodBar(load); bar.start();
  return [bar, h('div', { style: 'margin-bottom:14px' }, seg([['', 'Везде'], ...Object.entries(LOCS)], '', (x) => { location = x; load(...last); })), out];
}
function restReport() {
  const out = h('div');
  const load = async (location) => { try { const r = await get('/api/reports/stock', { location }); const rows = r.rows.filter((x) => x.qty > 0 || (!location && x.low)); fill(out, h('div', { class: 'money' }, card('Товаров в наличии', `${r.totalQty} шт.`), card('Стоимость остатков', uzs(r.totalValueUzs), 'total', 'по средней цене закупки'), card('Заканчиваются', String(r.lowCount), '', 'считая магазин и склад вместе')), stockTable(rows)); } catch (e) { fill(out, h('div', { class: 'err' }, e.message)); } };
  load('');
  return [h('div', { style: 'margin-bottom:14px' }, seg([['', 'Магазин и склад'], ...Object.entries(LOCS)], '', load)), out];
}
export function reports() {
  const body = h('div'), T = { fin: finReport, sold: soldReport, rest: restReport, moves: () => movesList() };
  fill(body, T.fin());
  const tabs = h('div', { class: 'tabs' });
  const draw = (cur) => fill(tabs, [['fin', 'Прибыль и деньги'], ['sold', 'Проданные товары'], ['rest', 'Остатки и их стоимость'], ['moves', 'Движение товаров']].map(([k, t]) => h('button', { class: k === cur ? 'on' : '', onclick: () => { draw(k); fill(body, T[k]()); } }, t)));
  draw('fin');
  return h('div', {}, head('Отчёты'), tabs, body);
}

// ---------- резервные копии ----------
const KIND = { auto: 'Ежедневная', before: 'Перед изменением или удалением', manual: 'Сделана вручную', safety: 'Перед восстановлением', update: 'Перед обновлением программы' };
const size = (n) => (n > 1e6 ? `${(n / 1048576).toFixed(1).replace('.', ',')} МБ` : `${Math.ceil(n / 1024)} КБ`);
async function restoreFlow(source, info, when) {
  const yes = await dialog('Восстановить данные из копии?', (close) => {
    const ok = h('input', { type: 'checkbox', onchange: () => { b.disabled = !ok.checked; } }), b = h('button', { class: 'primary danger', disabled: true, onclick: () => close(true) }, 'Восстановить');
    return [facts(['Копия сделана', h('span', { class: 'bigsum' }, when ? dt(when) : 'дата неизвестна')], ['Последняя операция', dt(info.lastOperationAt)], ['Операций в копии', info.operations], ['Товаров в копии', info.products]),
      h('div', { class: 'note', style: 'margin-top:14px' }, h('p', { class: 'strong' }, 'Текущие данные будут заменены данными из этой копии.'), 'Всё, что записано после даты копии, исчезнет из программы. Перед заменой программа сохранит текущие данные отдельной копией, чтобы можно было вернуться.'),
      h('label', { class: 'row mid', style: 'cursor:pointer' }, ok, 'Я понимаю, что текущие данные будут заменены'), h('div', { class: 'foot' }, h('button', { onclick: () => close() }, 'Отмена'), b)];
  }, { small: true });
  if (!yes) return;
  await api('POST', '/api/backups/restore', { source, confirm: true });
  await dialog('Данные восстановлены', (close) => [h('p', {}, `Программа работает с данными${when ? ` от ${dt(when)}` : ' из копии'}. Проверьте курс доллара и остатки в кассе.`), h('div', { class: 'foot' }, h('button', { class: 'primary', autofocus: true, onclick: () => close() }, 'Понятно'))], { small: true });
  location.hash = '#/home'; location.reload();
}
export function backupsCard({ recovery = false } = {}) {
  const box = h('div', { class: 'card' }), list = h('div');
  const load = async () => {
    const rows = await get('/api/backups');
    fill(list, table([{ t: 'Дата и время', cls: 'nowrap', get: (b) => dt(b.createdAt) }, { t: 'Вид копии', get: (b) => KIND[b.kind] }, { t: 'Размер', cls: 'n', get: (b) => size(b.size) }, { t: '', cls: 'act', get: (b) => [h('a', { class: 'btn slim', href: `/api/backups/download/${b.name}`, download: b.name }, 'Скачать'), action('Восстановить', async () => { const i = await get(`/api/backups/info/${b.name}`); await restoreFlow(b.name, i, b.createdAt); }, { cls: 'slim' })] }], rows, { empty: 'Копий пока нет' }));
  };
  const file = h('input', { type: 'file', accept: '.db', hidden: true, onchange: async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    try { const i = await api('POST', '/api/backups/upload', new Blob([f])); await restoreFlow('upload', i, i.createdAt); } catch (e) { toast(e.message, 'e'); }
  } });
  const exportForm = () => dialog('Сохранить копию на флешку', (close) => {
    const slot = h('div', {}, 'Ищу флешки и диски…'), err = errBox(); let root = null;
    const find = async () => { root = null; fill(slot, 'Ищу флешки и диски…'); const d = await get('/api/drives'); d.sort((a, b) => b.removable - a.removable); fill(slot, d.length ? [h('p', {}, 'Выберите, куда сохранить:'), h('div', { class: 'picker' }, d.map((x) => { const r = h('input', { type: 'radio', name: 'drive', style: 'width:20px;min-height:20px', onchange: () => { root = x.root; } }); if (x.removable && !root) { r.checked = true; root = x.root; } return h('label', { class: 'row mid', style: 'padding:10px 14px;cursor:pointer' }, r, h('span', { class: 'strong' }, `${x.removable ? 'Флешка' : 'Диск'} ${x.letter}`), x.label, h('span', { class: 'muted' }, `свободно ${size(x.free)}`)); }))] : h('div', { class: 'note' }, 'Флешка не найдена. Вставьте её в компьютер и нажмите «Обновить список».')); };
    find().catch((e) => fill(slot, e.message));
    return [slot, err, h('div', { class: 'foot' }, h('button', { onclick: () => close() }, 'Отмена'), h('div', { class: 'r' }, action('Обновить список', find, { cls: '', err }), action('Сохранить копию', async () => { if (!root) throw new Error('Выберите флешку или диск.'); const r = await api('POST', '/api/backups/export', { root }); toast(`Копия сохранена: ${r.file}`); close(true); load(); }, { err })))];
  }, { small: true });
  load().catch((e) => toast(e.message, 'e'));
  return fill(box, h('h2', {}, 'Резервные копии'), h('p', { class: 'muted' }, 'Программа сама делает копию каждый день и перед важными изменениями. Копии на этом компьютере хранятся 7 дней. Раз в неделю сохраняйте копию на флешку: она поможет, если компьютер сломается.'),
    h('div', { class: 'row', style: 'margin-bottom:14px' }, !recovery && [h('button', { class: 'primary', onclick: exportForm }, 'Сохранить копию на флешку'), action('Создать копию сейчас', async () => { await api('POST', '/api/backups', {}); toast('Копия создана'); await load(); }, { cls: '' })], h('button', { onclick: () => file.click() }, 'Восстановить из файла…'), file), list);
}
export async function settings() {
  const s = await get('/api/settings'), rates = await get('/api/rates');
  state.settings = s;
  const name = input({ value: s.shopName, maxLength: 80, placeholder: 'Например: Шины и масла' }), min = intInput(s.defaultMinStock), err = errBox();
  return h('div', {}, head('Настройки'), h('div', { class: 'card' }, h('h2', {}, 'Курс доллара'), h('div', { class: 'row mid' }, h('span', { class: 'bigsum' }, s.rateE2 ? `1 $ = ${rateText(s.rateE2)}` : 'Курс не указан'), s.rateSetAt && h('span', { class: 'muted' }, `установлен ${dt(s.rateSetAt)}`), h('button', { class: 'primary', onclick: async () => { if (await rateForm()) go('#/settings'); } }, 'Изменить курс')),
    rates.length > 1 && h('details', { style: 'margin-top:12px' }, h('summary', { style: 'cursor:pointer' }, 'Прошлые курсы'), h('div', { class: 'narrow', style: 'margin-top:8px' }, table([{ t: 'Установлен', get: (r) => dt(r.setAt) }, { t: 'Курс', cls: 'n', get: (r) => rateText(r.rateE2) }], rates)))),
  h('div', { class: 'card' }, h('h2', {}, 'Магазин'), h('div', { class: 'grid2 narrow' }, field('Название магазина', name), field('Предупреждать об остатке у новых товаров, шт.', min, { hint: '0 — не предупреждать' })), err, h('div', { style: 'margin-top:14px' }, action('Сохранить', async () => { state.settings = await api('PUT', '/api/settings', { shopName: name.value, defaultMinStock: need(min.int, 'Остаток') ?? 0 }); toast('Сохранено'); }, { err }))),
  backupsCard(), h('div', { class: 'card' }, h('h2', {}, 'О программе'), facts(['Программа', `Highway, версия ${state.version}`], ['Где хранятся данные', 'Только на этом компьютере'], ['Интернет', 'Не нужен'])));
}
export async function home(icons) {
  const st = await get('/api/reports/stock');
  const tile = (href, icon, t, s, cls = '') => h('a', { class: `btn tile ${cls}`, href }, icon, t, h('small', {}, s));
  return h('div', {}, h('div', { class: 'head' }, h('h1', {}, state.settings.shopName || 'Highway'), h('button', { onclick: async () => { if (await rateForm()) go('#/home'); } }, `Курс доллара: ${rateText(state.settings.rateE2)}`)),
    st.rows.length === 0 && h('div', { class: 'note' }, 'С чего начать: добавьте свои товары в разделе «Товары», затем внесите деньги, которые сейчас в кассе, в разделе «Финансы».'),
    st.lowCount > 0 && h('div', { class: 'note row mid' }, `Заканчиваются товары: ${st.lowCount}.`, link('#/stock', 'Посмотреть склад', 'slim')),
    h('div', { class: 'tiles' }, tile('#/sales/new', icons('sales'), 'Новая продажа', 'Продать товар', 'first'), tile('#/purchases/new', icons('purchases'), 'Новая закупка', 'Принять новый товар'), tile('#/returns/new', icons('returns'), 'Возврат', 'Покупатель вернул товар'), tile('#/customers/pay', icons('customers'), 'Оплата долга', 'Покупатель принёс деньги'), tile('#/finance/expense', icons('finance'), 'Записать расход', 'Аренда, доставка, зарплата'), tile('#/stock/transfer', icons('stock'), 'Переместить товар', 'Между магазином и складом')));
}
