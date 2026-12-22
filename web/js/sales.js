import { h, fill, get, api, table, field, input, select, seg, moneyInput, qtyInput, intInput, need, action, errBox, toast, showWarnings, head, link, steps, go, uid, debounce, confirmBox, uzs, usd, cash, dt, rateText, usdToUzs, uzsToUsd, METHODS, MONEY, isDebt, owes, debtText, LOCS, curOf, matches, state, whenInput, whenField, facts } from './core.js';
import { opsList, saleCols, productPicker } from './lists.js';

function list(tab = 'sales') {
  const body = h('div');
  const draw = (t) => fill(body, t === 'sales'
    ? opsList({ fixed: { type: 'sale' }, search: 'Поиск: номер, товар или покупатель', columns: saleCols, empty: 'Продаж пока нет. Нажмите «Новая продажа».' })
    : opsList({ fixed: { type: 'return' }, search: 'Поиск: номер, товар или покупатель', empty: 'Возвратов пока нет.', columns: [
      { t: 'Номер и дата', cls: 'nowrap', get: (o) => [o.number, h('div', { class: 'small muted' }, dt(o.occurredAt))] }, { t: 'К продаже', cls: 'nowrap', get: (o) => o.sourceNumber }, { t: 'Товары', get: (o) => o.items }, { t: 'Деньги возвращены', get: (o) => METHODS[o.method] }, { t: 'Сумма', cls: 'n', get: (o) => (o.totalUsd !== null ? usd(o.totalUsd) : uzs(o.totalUzs)) }] }));
  draw(tab);
  return h('div', {}, head('Продажи', link('#/sales/new', 'Новая продажа', 'primary'), link('#/returns/new', 'Оформить возврат')),
    h('div', { style: 'margin-bottom:14px' }, seg([['sales', 'Продажи'], ['returns', 'Возвраты']], tab, draw)), body);
}

// ---------- продажа: товары → оплата → проверка ----------
async function saleWizard(id) {
  const STEPS = ['Товары', 'Оплата', 'Проверка'];
  const [products, customers, old] = await Promise.all([get('/api/products'), get('/api/customers'), id ? get(`/api/operations/${id}`) : null]);
  const box = h('div'), err = errBox(), requestId = uid();
  const rateE2 = old?.rateE2 ?? state.settings.rateE2;
  let location = old?.location ?? 'store', quote = null, token = 0;
  let lines = (old?.lines || []).map((l) => ({ id: l.id, productId: l.productId, name: l.name, qty: l.qty, currency: l.currency, price: l.price, discountType: l.discountType || '', discountValue: l.discountValue, returned: l.returnedQty }));
  const pays = Object.fromEntries((old?.payments || []).map((p) => [p.method, p.amount]));
  let customer = old?.customerId ? { id: old.customerId, name: old.customerName, phone: old.customerPhone } : null;
  let fresh = { name: '', phone: '' };
  const comment = input({ value: old?.comment || '', maxLength: 500 }), when = whenInput(old?.occurredAt);
  const title = id ? `Изменение продажи ${old.number}` : 'Новая продажа';
  const cancel = () => link(id ? `#/op/${id}` : '#/sales', 'Отмена');
  const shell = (n, ...x) => { err.hidden = true; fill(box, h('div', { class: 'head' }, h('h1', {}, title)), steps(STEPS, n), x); document.getElementById('main').scrollTop = 0; };
  const byId = new Map(products.map((p) => [p.id, p]));
  // при правке товар этой же продажи считаем доступным
  const stock = (pid) => {
    const p = byId.get(pid);
    const now = p ? (location === 'store' ? p.qtyStore : p.qtyWarehouse) : 0;
    return now + (old && old.location === location ? old.lines.filter((l) => l.productId === pid).reduce((n, l) => n + l.qty - l.returnedQty, 0) : 0);
  };
  const taken = (pid) => lines.filter((l) => l.productId === pid).reduce((n, l) => n + (l.qty || 0) - (l.returned || 0), 0);
  const payload = () => ({ saleId: id, location, rateE2, lines: lines.map(({ id: lid, productId, qty, currency, price, discountType, discountValue }) => ({ id: lid, productId, qty, currency, price: price ?? 0, discountType: discountType || null, discountValue: discountValue || 0 })) });
  const checkLines = () => {
    if (!lines.length) throw new Error('Добавьте хотя бы один товар.');
    for (const l of lines) {
      if (!Number.isInteger(l.qty) || l.qty < 1) throw new Error(`«${l.name}»: укажите количество.`);
      if (l.price === null || Number.isNaN(l.price)) throw new Error(`«${l.name}»: укажите цену.`);
      if (Number.isNaN(l.discountValue)) throw new Error(`«${l.name}»: скидка указана неверно.`);
      if (taken(l.productId) > stock(l.productId)) throw new Error(`«${l.name}»: ${location === 'store' ? 'в магазине' : 'на складе'} есть только ${stock(l.productId)} шт., а выбрано ${taken(l.productId)}. Уменьшите количество или переместите товар в разделе «Склад».`);
    }
  };

  const stepGoods = () => {
    const tbl = h('div'), sum = h('span', { class: 'bigsum' }), sumUsd = h('span', { class: 'muted' });
    let totals = [], badQuote = false;
    const recount = async () => {
      const my = ++token; quote = null;
      if (!lines.length) { sum.textContent = uzs(0); sumUsd.textContent = ''; return; }
      if (lines.some((l) => !Number.isInteger(l.qty) || l.qty < 1 || l.price === null || Number.isNaN(l.price) || Number.isNaN(l.discountValue))) { sum.textContent = '—'; return; }
      try {
        const q = await api('POST', '/api/sales/quote', payload());
        if (my !== token) return;
        quote = q; if (badQuote) { err.hidden = true; badQuote = false; }
        sum.textContent = uzs(q.totalUzs); sumUsd.textContent = `или ${usd(q.totalUsd)}`;
        q.lines.forEach((l, i) => totals[i] && (totals[i].textContent = cash(l.net, l.currency)));
      } catch (e) { if (my === token) { sum.textContent = '—'; badQuote = true; err.textContent = e.message; err.hidden = false; } }
    };
    const later = debounce(recount, 200);
    const change = () => { state.dirty = true; if (!badQuote) err.hidden = true; totals.forEach((t) => { t.textContent = '…'; }); warn(); later(); };
    const warns = [];
    const warn = () => lines.forEach((l, i) => { const over = taken(l.productId) > stock(l.productId); if (warns[i]) { warns[i].textContent = over ? `Не хватает! Есть только ${stock(l.productId)} шт.` : `Есть ${stock(l.productId)} шт.`; warns[i].className = `small ${over ? 'bad strong' : 'muted'}`; } });
    const draw = () => {
      totals = []; warns.length = 0;
      if (!lines.length) fill(tbl, h('div', { class: 'scroll empty' }, 'Выберите товар из списка выше.'));
      else fill(tbl, h('div', { class: 'scroll lines' }, h('table', {}, h('thead', {}, h('tr', {}, ['Товар', 'Количество', 'Цена за штуку', 'Скидка на строку', 'Итого'].map((x) => h('th', {}, x)))), h('tbody', {}, lines.map((l, i) => {
        const t = h('span', { class: 'strong nowrap' }, '…'), w = h('div'), p = byId.get(l.productId);
        totals.push(t); warns.push(w);
        const price = moneyInput(l.currency, l.price, (n) => { l.price = n; change(); }, { 'aria-label': 'Цена' });
        const disc = l.discountType === 'percent'
          ? input({ class: 'num', inputMode: 'decimal', value: l.discountValue ? String(l.discountValue / 100).replace('.', ',') : '', 'aria-label': 'Скидка в процентах', oninput: (e) => { const s = e.target.value.trim().replace(',', '.'); l.discountValue = s === '' ? 0 : /^\d{1,3}(\.\d{0,2})?$/.test(s) && Number(s) <= 100 ? Math.round(Number(s) * 100) : NaN; e.target.classList.toggle('wrong', Number.isNaN(l.discountValue)); change(); } })
          : l.discountType === 'amount' ? moneyInput(l.currency, l.discountValue || null, (n) => { l.discountValue = n ?? 0; change(); }, { 'aria-label': 'Скидка' }) : null;
        return h('tr', {}, h('td', {}, l.name, h('div', { class: 'row mid', style: 'gap:8px;margin-top:3px' }, w, h('button', { class: 'slim danger', onclick: () => { lines.splice(i, 1); draw(); change(); } }, 'Убрать'))), h('td', {}, qtyInput(l.qty, (n) => { l.qty = n; change(); })),
          h('td', {}, h('div', { class: 'pair' }, price, select([['UZS', 'сум'], ['USD', '$']], l.currency, (c) => {
            // цена в другой валюте берётся из карточки товара; если её нет — пересчитывается по курсу
            const own = c === 'USD' ? p?.sellUsd : p?.sellUzs;
            const base = Number.isNaN(l.price) ? null : l.price;
            l.price = own ?? (base === null ? null : c === 'USD' ? uzsToUsd(base, rateE2) : usdToUzs(base, rateE2));
            l.currency = c; if (l.discountType === 'amount') l.discountValue = 0; draw(); change();
          }, { 'aria-label': 'Валюта цены' }))),
          h('td', {}, h('div', { class: 'pair' }, select([['', 'нет'], ['amount', l.currency === 'USD' ? '$' : 'сум'], ['percent', '%']], l.discountType, (x) => { l.discountType = x; l.discountValue = 0; draw(); change(); }, { 'aria-label': 'Вид скидки' }), disc)),
          h('td', { class: 'n' }, t));
      })))));
      warn();
    };
    const picker = productPicker(products, { location, onpick: (p) => {
      const same = lines.find((l) => l.productId === p.id);
      if (same) { same.qty = (same.qty || 0) + 1; toast(`Количество увеличено: ${same.qty} шт.`); } else {
        const cur = p.sellUzs !== null || p.sellUsd === null ? 'UZS' : 'USD';
        lines.push({ productId: p.id, name: p.name, qty: 1, currency: cur, price: cur === 'USD' ? p.sellUsd : p.sellUzs, discountType: '', discountValue: 0 });
      }
      draw(); change();
    } });
    draw(); recount();
    shell(0, h('div', { class: 'card' }, h('div', { class: 'row mid', style: 'margin-bottom:12px' }, h('span', {}, 'Откуда продаём:'), seg(Object.entries(LOCS), location, (x) => { location = x; picker.setLocation(x); draw(); change(); })), picker), tbl, err,
      h('div', { class: 'foot' }, cancel(), h('div', { class: 'r' }, 'Итого:', sum, sumUsd, action('К оплате →', async () => { checkLines(); await recount(); if (!quote) throw new Error(err.hidden ? 'Проверьте товары.' : err.textContent); stepPay(); }, { cls: 'primary big', err }))));
  };

  const equiv = (m) => (curOf(m) === 'USD' ? usdToUzs(pays[m] || 0, rateE2) : pays[m] || 0);
  const left = () => quote.totalUzs - Object.keys(METHODS).reduce((n, m) => n + equiv(m), 0);
  const onDebt = () => pays.debt > 0 || pays.debt_usd > 0;
  const stepPay = () => {
    const status = h('div', { class: 'bigsum' }), equivs = {}, inputs = {}, who = h('div');
    const show = () => {
      const n = left();
      status.textContent = Number.isNaN(n) ? 'Проверьте суммы' : n > 0 ? `Осталось распределить: ${uzs(n)}` : n < 0 ? `Лишние: ${uzs(-n)}` : 'Сумма сходится ✓';
      status.className = `bigsum ${n === 0 ? 'ok' : 'bad'}`;
      equivs.cash_usd.textContent = pays.cash_usd ? `= ${uzs(equiv('cash_usd'))}` : `Курс: ${rateText(rateE2)}`;
      equivs.debt_usd.textContent = pays.debt_usd ? `= ${uzs(equiv('debt_usd'))}` : 'Долг не меняется с курсом';
      note.textContent = onDebt() ? 'Продажа в долг: покупателя нужно указать обязательно.' : 'Покупателя можно не указывать.';
      note.className = onDebt() && !customer && !fresh.name.trim() ? 'bad strong' : 'muted';
    };
    const note = h('p');
    const rest = (m) => {
      pays[m] = 0; const n = Math.max(0, left());
      // если цена в долларах — берём ровно её, без копеечной разницы от пересчёта
      pays[m] = curOf(m) === 'USD' ? (n === quote.totalUzs || usdToUzs(quote.totalUsd, rateE2) === n ? quote.totalUsd : uzsToUsd(n, rateE2)) : n;
      inputs[m].money = pays[m] || null; state.dirty = true; show();
    };
    const rows = Object.entries(METHODS).map(([m, name]) => {
      inputs[m] = moneyInput(curOf(m), pays[m] || null, (n) => { pays[m] = n ?? 0; state.dirty = true; show(); }, { round: true, 'aria-label': name });
      equivs[m] = h('span', { class: 'muted' }, m === 'debt' ? 'Покупатель заплатит позже' : '');
      return [h('span', { class: 'strong' }, name), h('div', { class: 'with' }, inputs[m], h('span', { style: 'align-self:center;flex:none;width:36px' }, curOf(m) === 'USD' ? '$' : 'сум')), h('button', { onclick: () => rest(m) }, 'Весь остаток'), equivs[m]];
    });
    const drawWho = () => {
      if (customer) { fill(who, h('div', { class: 'row mid' }, h('span', { class: 'strong' }, customer.name, customer.phone && `, ${customer.phone}`), h('button', { class: 'slim', onclick: () => { customer = null; drawWho(); show(); } }, 'Выбрать другого'))); return; }
      const found = h('div');
      const search = () => {
        const q = fresh.name.trim();
        const f = q ? customers.filter((c) => matches(`${c.name} ${c.phone || ''}`, q)).slice(0, 6) : [];
        fill(found, f.length > 0 && h('div', { class: 'picker' }, f.map((c) => h('button', { type: 'button', onclick: () => { customer = c; fresh = { name: '', phone: '' }; drawWho(); show(); } }, h('span', {}, c.name, c.phone && `, ${c.phone}`), h('span', { class: 'side' }, owes(c) ? `долг ${debtText(c)}` : 'выбрать')))));
      };
      fill(who, h('div', { class: 'grid2' }, field('Имя покупателя', input({ value: fresh.name, maxLength: 100, oninput: (e) => { fresh.name = e.target.value; search(); show(); } })), field('Телефон', input({ value: fresh.phone, maxLength: 40, inputMode: 'tel', oninput: (e) => { fresh.phone = e.target.value; } }))), found,
        h('p', { class: 'hint' }, 'Если покупатель уже есть в списке, он появится ниже имени — нажмите на него. Новый сохранится сам.'));
      search();
    };
    drawWho(); show();
    shell(1, h('div', { class: 'card' }, h('p', {}, 'К оплате: ', h('span', { class: 'bigsum' }, uzs(quote.totalUzs)), h('span', { class: 'muted' }, `  или ${usd(quote.totalUsd)}`)),
      h('p', { class: 'muted' }, 'Напишите, сколько покупатель платит каждым способом. Можно использовать несколько способов сразу.'), h('div', { class: 'pay' }, rows), h('div', { style: 'margin-top:16px' }, status)),
    h('div', { class: 'card' }, h('h2', {}, 'Покупатель'), note, who), err,
    h('div', { class: 'foot' }, h('button', { onclick: stepGoods }, '← Назад к товарам'), h('div', { class: 'r' }, cancel(), action('Проверить →', () => {
      for (const m of Object.keys(METHODS)) need(pays[m], METHODS[m]);
      const n = left();
      if (n > 0) throw new Error(`Осталось распределить ${uzs(n)}. Укажите, чем это оплачено, или запишите в долг.`);
      if (n < 0) throw new Error(`Введено больше, чем нужно: лишние ${uzs(-n)}.`);
      if (onDebt() && !customer && !fresh.name.trim()) throw new Error('Для продажи в долг укажите имя покупателя.');
      stepCheck();
    }, { cls: 'primary big', err }))));
  };

  const stepCheck = () => {
    const q = quote;
    shell(2, h('div', { class: 'card' }, h('h2', {}, `Товары — ${LOCS[location].toLowerCase()}`), table([{ t: 'Товар', get: (l) => l.name }, { t: 'Количество', cls: 'n', get: (l) => `${l.qty} шт.` }, { t: 'Цена', cls: 'n', get: (l) => cash(l.price, l.currency) }, { t: 'Скидка', cls: 'n', get: (l) => (l.d ? cash(l.d, l.currency) : null) }, { t: 'Итого', cls: 'n', get: (l) => cash(l.net, l.currency) }],
      lines.map((l, i) => ({ ...l, d: q.lines[i].discount, net: q.lines[i].net }))),
    facts(['Сумма продажи', h('span', { class: 'bigsum' }, uzs(q.totalUzs))], ...Object.keys(METHODS).filter((m) => pays[m] > 0).map((m) => [METHODS[m], h('span', { class: isDebt(m) ? 'bad strong' : '' }, cash(pays[m], curOf(m)), curOf(m) === 'USD' && ` (${uzs(equiv(m))})`)]), ['Покупатель', customer?.name || fresh.name.trim() || 'не указан'], ['Курс доллара', rateText(rateE2)]),
    h('div', { class: 'grid2', style: 'margin-top:14px' }, whenField(when), field('Комментарий (необязательно)', comment))), err,
    h('div', { class: 'foot' }, h('button', { onclick: stepPay }, '← Назад к оплате'), h('div', { class: 'r' }, cancel(), action(id ? 'Сохранить изменения' : 'Оформить продажу', async () => {
      if (id && !(await confirmBox('Сохранить изменения в продаже?', 'Остатки, касса, долги и прибыль будут пересчитаны. Перед этим программа сама сохранит резервную копию.', 'Сохранить', { danger: false }))) return;
      const r = await api(id ? 'PUT' : 'POST', `/api/sales${id ? `/${id}` : ''}`, { ...payload(), requestId, payments: Object.keys(METHODS).filter((m) => pays[m] > 0).map((m) => ({ method: m, amount: pays[m] })), customerId: customer?.id ?? null, customer: customer ? null : fresh, occurredAt: when.value, comment: comment.value });
      toast(id ? `Продажа ${r.number} изменена` : `Продажа ${r.number} оформлена: ${uzs(r.totalUzs)}`); showWarnings(r); go(`#/op/${r.id}`);
    }, { cls: 'primary big', err }))));
  };
  stepGoods();
  return box;
}

// ---------- возврат: продажа → товары → деньги → проверка ----------
async function returnWizard(saleId) {
  const STEPS = ['Продажа', 'Что возвращают', 'Как вернуть деньги', 'Проверка'];
  const box = h('div'), err = errBox(), requestId = uid(), when = whenInput(), comment = input({ maxLength: 500 });
  let sale = null, qty = {}, quote = null, method = null;
  const shell = (n, ...x) => { err.hidden = true; fill(box, h('div', { class: 'head' }, h('h1', {}, 'Возврат товара')), steps(STEPS, n), x); };
  const body = () => ({ saleId: sale.id, lines: Object.entries(qty).filter(([, n]) => n > 0).map(([lineId, n]) => ({ lineId: Number(lineId), qty: n })) });
  const amount = () => (curOf(method) === 'USD' ? usd(quote.totalUsd) : uzs(quote.totalUzs));
  const pick = async (id) => { sale = await get(`/api/operations/${id}`); qty = {}; const l = sale.lines.filter((x) => x.qty > x.returnedQty); if (l.length === 1) qty[l[0].id] = 1; stepWhat(); };
  const stepFind = () => shell(0, h('p', {}, 'Найдите продажу, по которой возвращают товар, и нажмите на неё.'), opsList({ fixed: { type: 'sale' }, search: 'Номер продажи, товар или покупатель', columns: saleCols, empty: 'Продаж пока нет.', onrow: (o) => pick(o.id).catch((e) => toast(e.message, 'e')) }), link('#/sales', 'Отмена'));
  const stepWhat = () => {
    state.dirty = true;
    shell(1, h('p', {}, `Продажа ${sale.number} от ${dt(sale.occurredAt)}`, sale.customerName && `, покупатель: ${sale.customerName}`),
      table([{ t: 'Товар', get: (l) => l.name }, { t: 'Продано', cls: 'n', get: (l) => `${l.qty} шт.` }, { t: 'Уже возвращено', cls: 'n', get: (l) => (l.returnedQty ? `${l.returnedQty} шт.` : null) }, { t: 'Стоимость', cls: 'n', get: (l) => cash(l.net, l.currency) },
        { t: 'Сколько возвращают', get: (l) => (l.returnedQty >= l.qty ? 'Всё уже возвращено' : h('div', { class: 'row mid' }, intInput(qty[l.id] ?? '', (n) => { qty[l.id] = n ?? 0; }, { style: 'width:90px', 'aria-label': 'Сколько возвращают' }), `из ${l.qty - l.returnedQty}`)) }], sale.lines), err,
      h('div', { class: 'foot' }, h('button', { onclick: stepFind }, '← Другая продажа'), h('div', { class: 'r' }, link('#/sales', 'Отмена'), action('Далее →', async () => {
        for (const n of Object.values(qty)) need(n, 'Сколько возвращают');
        if (!body().lines.length) throw new Error('Укажите, сколько штук возвращают.');
        quote = await api('POST', '/api/returns/quote', body()); stepMoney();
      }, { err }))));
  };
  const stepMoney = () => {
    const opts = Object.entries(MONEY);
    if (sale.customerId && quote.debt >= quote.totalUzs && quote.totalUzs > 0) opts.push(['debt', 'Уменьшить долг в сумах']);
    if (sale.customerId && quote.debtUsd > 0 && quote.debtUsd + 5 >= quote.totalUsd && quote.totalUsd > 0) opts.push(['debt_usd', 'Уменьшить долг в долларах']);
    if (!opts.some(([m]) => m === method)) method = null;
    const sum = h('span', { class: 'bigsum' }, uzs(quote.totalUzs)), tip = h('p', { class: 'hint' });
    const show = () => { sum.textContent = amount(); tip.textContent = curOf(method) === 'USD' ? `Доллары считаются по курсу самой продажи: ${rateText(quote.rateE2)}.` : ''; };
    show();
    shell(2, h('div', { class: 'card' }, h('p', {}, 'Вернуть покупателю: ', sum), tip, owes(quote) && h('div', { class: 'note' }, `За покупателем числится долг: ${debtText(quote)}.`), h('p', {}, 'Как вернуть деньги?'), seg(opts, method, (m) => { method = m; show(); })), err,
      h('div', { class: 'foot' }, h('button', { onclick: stepWhat }, '← Назад'), h('div', { class: 'r' }, link('#/sales', 'Отмена'), action('Далее →', () => { if (!method) throw new Error('Выберите, как вернуть деньги.'); stepCheck(); }, { err }))));
  };
  const stepCheck = () => shell(3, h('div', { class: 'card' }, facts(['Продажа', sale.number], ...body().lines.map((x) => ['Товар', `${sale.lines.find((l) => l.id === x.lineId).name} — ${x.qty} шт.`]), ['Товар вернётся в', LOCS[sale.location].toLowerCase()], ['Как вернуть', isDebt(method) ? `Уменьшить: ${METHODS[method].toLowerCase()}` : METHODS[method]], ['Сумма возврата', h('span', { class: 'bigsum' }, amount())]),
    h('div', { class: 'grid2', style: 'margin-top:14px' }, whenField(when), field('Комментарий (необязательно)', comment))), err,
  h('div', { class: 'foot' }, h('button', { onclick: stepMoney }, '← Назад'), h('div', { class: 'r' }, link('#/sales', 'Отмена'), action('Оформить возврат', async () => {
    const r = await api('POST', '/api/returns', { ...body(), requestId, method, occurredAt: when.value, comment: comment.value });
    toast(`Возврат ${r.number} оформлен`); go(`#/op/${r.id}`);
  }, { cls: 'primary big', err }))));
  if (saleId) await pick(saleId); else stepFind();
  return box;
}
export const sales = (a, b) => (a === 'new' ? saleWizard() : a === 'edit' ? saleWizard(Number(b)) : list());
export const returns = (a, b) => returnWizard(b && Number(b));
