// Списки операций, карточка операции, выбор товара — используются в нескольких разделах.
import { h, fill, get, dateInput, dateField, api, table, field, input, select, debounce, uzs, usd, cash, dt, matches, TYPES, METHODS, MONEY, isDebt, LOCS, link, facts, rateText, confirmBox, toast, showWarnings, go, action } from './core.js';

export function opText(o) {
  if (o.type === 'expense' || o.type === 'income') return [o.title, o.comment].filter(Boolean).join('. ') || TYPES[o.type];
  if (o.type === 'exchange') return o.currency === 'USD' ? 'Доллары → сумы' : 'Сумы → доллары';
  if (o.type === 'payment') return o.customerName;
  if (o.type === 'transfer') return `${LOCS[o.location]} → ${LOCS[o.toLocation]}: ${o.items}`;
  return o.items;
}
const sums = (o) => (o.type === 'transfer' ? '—' : o.totalUsd !== null ? [usd(o.totalUsd), h('div', { class: 'small muted' }, uzs(o.totalUzs))] : uzs(o.totalUzs));
const how = (o) => [...(o.accounts ? o.accounts.split(',').map((a) => METHODS[a]) : []), o.hasDebt && o.type !== 'payment' ? 'Долг' : null].filter(Boolean).join(', ') || (o.type === 'purchase' ? 'Без списания' : '');

// fixed — постоянные условия; filters — какие поля показать.
export function opsList({ fixed = {}, type = false, method = false, dates = true, search = 'Поиск', columns, empty, onrow }) {
  const f = { offset: 0 }, limit = 50;
  const body = h('div');
  let token = 0;
  const cols = columns || [
    { t: 'Номер и дата', cls: 'nowrap', get: (o) => [o.number, h('div', { class: 'small muted' }, dt(o.occurredAt))] }, { t: 'Операция', cls: 'nowrap', get: (o) => TYPES[o.type] },
    { t: 'Описание', get: opText }, { t: 'Способ', get: how }, { t: 'Сумма', cls: 'n', get: sums }];
  const load = async () => {
    const my = ++token;
    try {
      const r = await get('/api/operations', { ...fixed, ...f, limit });
      if (my !== token) return;
      const filtered = f.q || f.from || f.to || f.type || f.method;
      fill(body, table(cols, r.rows, { empty: filtered ? 'Ничего не найдено. Измените условия поиска.' : empty, onrow: onrow || ((o) => go(`#/op/${o.id}`)) }),
        r.total > limit && h('div', { class: 'pager' },
          h('button', { disabled: f.offset === 0, onclick: () => { f.offset -= limit; load(); } }, '← Новее'),
          h('span', {}, `${f.offset + 1}–${Math.min(f.offset + limit, r.total)} из ${r.total}`),
          h('button', { disabled: f.offset + limit >= r.total, onclick: () => { f.offset += limit; load(); } }, 'Старее →')));
    } catch (e) { fill(body, h('div', { class: 'err' }, e.message)); }
  };
  const set = (k) => (x) => { f[k] = x; f.offset = 0; load(); };
  const typed = debounce(set('q'));
  const date = (k, label) => dateInput('', set(k), { label });
  load();
  return h('div', {}, h('div', { class: 'row', style: 'margin-bottom:12px' },
    search && h('div', { style: 'flex:1;min-width:240px' }, field(search, input({ type: 'search', placeholder: 'Начните вводить…', oninput: (e) => typed(e.target.value) }))),
    type && field('Вид операции', select([['', 'Все'], ...Object.entries(TYPES)], '', set('type'))),
    method && field('Способ оплаты', select([['', 'Все'], ...Object.entries(MONEY), ['debt', 'Долг']], '', set('method'))),
    dates && [dateField('С даты', date('from', 'С даты')), dateField('По дату', date('to', 'По дату'))]), body);
}
export const saleCols = [
  { t: 'Номер и дата', cls: 'nowrap', get: (o) => [o.number, h('div', { class: 'small muted' }, dt(o.occurredAt))] }, { t: 'Товары', get: (o) => o.items }, { t: 'Покупатель', get: (o) => o.customerName }, { t: 'Оплата', get: how },
  { t: 'Сумма', cls: 'n', get: (o) => [uzs(o.totalUzs), o.returnedUzs > 0 && h('div', { class: 'small bad' }, `возврат ${uzs(o.returnedUzs)}`)] }];

// ---------- выбор товара ----------
export function productPicker(products, { location, onpick, label = 'Найдите товар: размер, бренд или модель' }) {
  const box = h('div', { class: 'picker' });
  const q = input({ type: 'search', placeholder: 'Например: 205/55 Michelin' });
  let loc = location;
  const stock = (p) => (loc === 'store' ? p.qtyStore : loc === 'warehouse' ? p.qtyWarehouse : p.qty);
  const draw = () => {
    let found = products.filter((p) => matches(p.name, q.value));
    if (loc) found = [...found.filter((p) => stock(p) > 0), ...found.filter((p) => stock(p) <= 0)];
    const shown = found.slice(0, 40);
    fill(box, shown.length ? shown.map((p) => h('button', { type: 'button', disabled: !!loc && stock(p) <= 0, onclick: () => { onpick(p); q.value = ''; draw(); q.focus(); } },
      h('span', {}, p.name), h('span', { class: 'side' }, loc && stock(p) <= 0 ? 'нет в наличии' : `есть ${stock(p)} шт.`, p.sellUzs || p.sellUsd ? ` · ${p.sellUzs ? uzs(p.sellUzs) : usd(p.sellUsd)}` : '')))
      : h('div', { class: 'empty' }, products.length ? 'Такого товара нет. Проверьте написание.' : 'Товаров пока нет. Добавьте их в разделе «Товары».'),
    found.length > 40 && h('div', { class: 'empty small' }, `Показаны первые 40 из ${found.length}. Уточните поиск.`));
  };
  q.addEventListener('input', draw);
  draw();
  const el = h('div', {}, field(label, q), box);
  el.setLocation = (x) => { loc = x; draw(); };
  return el;
}

// ---------- карточка операции ----------
export const SECTION = { sale: 'sales', return: 'sales', purchase: 'purchases', payment: 'customers', transfer: 'stock', expense: 'finance', income: 'finance', exchange: 'finance' };
export const lineCols = (o) => [
  { t: 'Товар', get: (l) => l.name }, { t: 'Количество', cls: 'n', get: (l) => `${l.qty} шт.` },
  ...(o.type === 'transfer' ? [] : [{ t: 'Цена', cls: 'n', get: (l) => cash(l.price, l.currency) }]),
  ...(o.type === 'sale' ? [{ t: 'Скидка', cls: 'n', get: (l) => (l.discount ? [cash(l.discount, l.currency), l.discountType === 'percent' && ` (${String(l.discountValue / 100).replace('.', ',')}%)`] : null) }] : []),
  ...(o.type === 'transfer' ? [] : [{ t: 'Итого', cls: 'n', get: (l) => [cash(l.net, l.currency), l.currency === 'USD' && h('div', { class: 'small muted' }, uzs(l.netUzs))] }]),
  ...(o.type === 'sale' && o.returns?.length ? [{ t: 'Возвращено', cls: 'n', get: (l) => (l.returnedQty ? `${l.returnedQty} шт.` : null) }] : [])];

const EFFECT = {
  sale: 'Товар вернётся на остаток, а деньги и долг по этой продаже будут убраны.', return: 'Товар снова будет считаться проданным, а деньги вернутся в кассу.',
  purchase: 'Товар будет убран с остатка, а оплата вернётся в кассу.', transfer: 'Товар вернётся туда, откуда его переместили.', payment: 'Долг покупателя снова увеличится, а деньги уйдут из кассы.',
  expense: 'Деньги вернутся в кассу.', income: 'Эти деньги будут убраны из кассы.', exchange: 'Обмен будет отменён.' };

export async function opPage(id) {
  const o = await get(`/api/operations/${id}`);
  const back = `#/${SECTION[o.type]}`;
  const left = o.lines.some((l) => l.returnedQty < l.qty);
  const remove = async () => {
    const yes = await confirmBox(`Удалить: ${TYPES[o.type].toLowerCase()} ${o.number}?`, [EFFECT[o.type], o.returns.length ? h('p', { class: 'bad strong' }, `Вместе с продажей будут удалены её возвраты: ${o.returns.map((r) => r.number).join(', ')}.`) : null, 'Перед удалением программа сама сохранит резервную копию.'].filter(Boolean), 'Да, удалить');
    if (!yes) return;
    const r = await api('DELETE', `/api/operations/${id}`);
    toast(`${o.number} — удалено`); showWarnings(r); go(back);
  };
  const debtChange = o.payments.filter((p) => isDebt(p.method));
  return h('div', { 'data-type': o.type }, h('div', { class: 'head' }, link(back, '← Назад'), h('h1', {}, `${TYPES[o.type]} ${o.number}`),
    o.type === 'sale' && [left && link(`#/returns/new/${id}`, 'Оформить возврат'), link(`#/sales/edit/${id}`, 'Изменить')], o.type === 'purchase' && link(`#/purchases/edit/${id}`, 'Изменить'),
    action('Удалить', remove, { cls: 'danger' })),
  h('div', { class: 'card' }, facts(
    ['Дата и время', dt(o.occurredAt)], o.updatedAt && ['Изменено', dt(o.updatedAt)], o.source && ['К продаже', h('a', { href: `#/op/${o.source.id}` }, o.source.number)],
    o.type === 'transfer' ? ['Откуда → куда', `${LOCS[o.location]} → ${LOCS[o.toLocation]}`] : o.location && [o.type === 'purchase' ? 'Принято в' : 'Место', LOCS[o.location]],
    ['Покупатель', o.customerName && [o.customerName, o.customerPhone && `, ${o.customerPhone}`]], ['Поставщик', o.supplierName], ['Описание', o.title], ['Комментарий', o.comment],
    o.type !== 'transfer' && ['Курс доллара', rateText(o.rateE2)],
    o.type !== 'transfer' && o.type !== 'exchange' && ['Сумма', h('span', { class: 'strong' }, o.totalUsd !== null ? `${usd(o.totalUsd)} (${uzs(o.totalUzs)})` : uzs(o.totalUzs))],
    o.type === 'purchase' && !o.payments.length && ['Оплата', 'Из кассы не списывалось'])),
  o.lines.length > 0 && [h('h2', {}, 'Товары'), table(lineCols(o), o.lines)],
  o.payments.length > 0 && [h('h2', {}, o.type === 'sale' ? 'Оплата' : 'Движение денег'), table([
    { t: 'Способ', get: (p) => METHODS[p.method] }, { t: 'Сумма', cls: 'n', get: (p) => cash(p.amount, ['cash_usd', 'debt_usd'].includes(p.method) ? 'USD' : 'UZS') },
    { t: 'В сумах', cls: 'n', get: (p) => uzs(p.amountUzs) }], [...o.payments.filter((p) => !isDebt(p.method)), ...debtChange])],
  o.returns.length > 0 && [h('h2', {}, 'Возвраты по этой продаже'), table([
    { t: 'Номер', get: (r) => r.number }, { t: 'Дата и время', get: (r) => dt(r.occurredAt) }, { t: 'Деньги возвращены', get: (r) => METHODS[r.method] }, { t: 'Сумма', cls: 'n', get: (r) => uzs(r.totalUzs) }], o.returns, { onrow: (r) => go(`#/op/${r.id}`) }),
    h('p', { class: 'strong' }, `Сумма продажи после возвратов: ${uzs(o.totalUzs - o.returns.reduce((n, r) => n + r.totalUzs, 0))}`)]);
}
