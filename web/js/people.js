import { h, fill, get, api, dialog, field, input, action, errBox, toast, table, head, link, uzs, usd, cash, go, steps, seg, moneyInput, need, METHODS, MONEY, owes, debtText, curOf, usdToUzs, uzsToUsd, state, matches, confirmBox, uid, whenInput, whenField, facts, rateText } from './core.js';
import { opsList } from './lists.js';

export function personForm(kind, person) {
  const isC = kind === 'customers';
  return dialog(person ? 'Изменить данные' : isC ? 'Новый покупатель' : 'Новый поставщик', (close) => {
    const name = input({ value: person?.name || '', maxLength: 100 }), phone = input({ value: person?.phone || '', inputMode: 'tel', maxLength: 40, placeholder: '+998 90 123-45-67' }), comment = input({ value: person?.comment || '', maxLength: 500 });
    const err = errBox();
    return [h('div', { class: 'grid2' }, field(isC ? 'Имя' : 'Название', name, { wide: true }), field('Телефон', phone, { wide: true }), !isC && field('Комментарий', comment, { wide: true })), err,
      h('div', { class: 'foot' }, h('button', { onclick: () => close() }, 'Отмена'), action('Сохранить', async () => {
        const r = await api(person ? 'PUT' : 'POST', `/api/${kind}${person ? `/${person.id}` : ''}`, { name: name.value, phone: phone.value, comment: comment.value });
        toast('Сохранено'); close(r);
      }, { err }))];
  }, { small: true });
}

async function peopleList(kind) {
  const isC = kind === 'customers';
  const rows = await get(`/api/${kind}`);
  const body = h('div');
  const q = input({ type: 'search', placeholder: 'Имя или телефон', oninput: () => draw() });
  let only = 'all';
  const cols = [{ t: isC ? 'Имя' : 'Название', get: (c) => c.name }, { t: 'Телефон', get: (c) => c.phone }, isC ? { t: 'Долг', cls: 'n', get: (c) => h('span', { class: owes(c) ? 'bad strong' : '' }, debtText(c)) } : { t: 'Комментарий', get: (c) => c.comment },
    { t: '', cls: 'act', get: (c) => [isC && owes(c) && link(`#/customers/pay/${c.id}`, 'Принять оплату', 'slim'), h('button', { class: 'slim', onclick: () => go(`#/${kind}/${c.id}`) }, 'Открыть')] }];
  const draw = () => {
    const list = rows.filter((c) => matches(`${c.name} ${c.phone || ''} ${(c.phone || '').replace(/\D/g, '')}`, q.value) && (only === 'all' || owes(c)));
    fill(body, table(cols, list, { empty: rows.length ? 'Никого не найдено' : isC ? 'Покупателей пока нет. Они появятся, когда вы продадите товар в долг или добавите их здесь.' : 'Поставщиков пока нет. Указывать их необязательно.', onrow: (c) => go(`#/${kind}/${c.id}`),
      sum: isC && list.length > 0 && ['Всего долгов', '', debtText({ debt: list.reduce((n, c) => n + c.debt, 0), debtUsd: list.reduce((n, c) => n + c.debtUsd, 0) }), ''] }));
  };
  draw();
  return h('div', {}, head(isC ? 'Покупатели' : 'Поставщики', isC && link('#/customers/pay', 'Принять оплату долга', 'primary'),
    h('button', { class: isC ? '' : 'primary', onclick: async () => { if (await personForm(kind)) go(`#/${kind}`); } }, isC ? 'Добавить покупателя' : 'Добавить поставщика')),
  h('div', { class: 'row', style: 'margin-bottom:12px' }, h('div', { style: 'flex:1;max-width:460px' }, field('Поиск', q)), isC && seg([['all', 'Все'], ['debt', 'Только с долгом']], 'all', (x) => { only = x; draw(); })), body);
}
async function personPage(kind, id) {
  const isC = kind === 'customers';
  const c = isC ? await get(`/api/customers/${id}`) : (await get('/api/suppliers')).find((x) => x.id === id);
  if (!c) throw new Error('Поставщик не найден. Возможно, он уже удалён.');
  return h('div', {}, h('div', { class: 'head' }, link(`#/${kind}`, '← Назад'), h('h1', {}, c.name), isC && owes(c) && link(`#/customers/pay/${id}`, 'Принять оплату долга', 'primary'),
    !c.deleted_at && [h('button', { onclick: async () => { if (await personForm(kind, c)) go(`#/${kind}/${id}`); } }, 'Изменить'),
      action('Удалить', async () => {
        if (!(await confirmBox(`Удалить «${c.name}» из списка?`, 'Прошлые операции останутся в истории.', 'Да, удалить'))) return;
        await api('DELETE', `/api/${kind}/${id}`); toast('Удалено'); go(`#/${kind}`);
      }, { cls: 'danger' })]),
  h('div', { class: 'card' }, facts(['Телефон', c.phone || 'не указан'], isC && ['Общий долг', h('span', { class: owes(c) ? 'bad bigsum' : 'ok bigsum' }, owes(c) ? debtText(c) : 'Долга нет')], ['Комментарий', c.comment])),
  h('h2', {}, isC ? 'Покупки, возвраты и оплаты' : 'Закупки у поставщика'), opsList({ fixed: isC ? { customerId: id } : { supplierId: id }, search: null, type: false }));
}

// ---------- оплата долга: покупатель → сумма → проверка ----------
async function payWizard(id) {
  const STEPS = ['Покупатель', 'Сумма и способ', 'Проверка'];
  const box = h('div'), err = errBox(), requestId = uid();
  let c = id ? await get(`/api/customers/${id}`) : null;
  let method = 'cash_uzs', amount = null, debtCur = 'UZS';
  // какой долг гасим: если долг только в одной валюте, выбирать не нужно
  const first = () => { debtCur = c.debt > 0 ? 'UZS' : 'USD'; method = debtCur === 'USD' ? 'cash_usd' : 'cash_uzs'; amount = null; };
  const comment = input({ maxLength: 500 }), when = whenInput();
  const { rateE2 } = state.settings;
  const cur = () => curOf(method);
  const inUzs = () => (cur() === 'USD' ? usdToUzs(amount || 0, rateE2) : amount || 0);
  const owed = () => (debtCur === 'USD' ? c.debtUsd : c.debt);
  // сколько нужно заплатить выбранным способом, чтобы закрыть весь долг
  const full = () => (debtCur === cur() ? owed() : cur() === 'USD' ? uzsToUsd(owed(), rateE2) : Math.max(1000, usdToUzs(owed(), rateE2)));
  // на сколько уменьшится долг, в валюте долга (окончательно считает служба)
  const cut = () => (!amount || amount === full() ? (amount ? owed() : 0) : debtCur === 'UZS' ? inUzs() : cur() === 'USD' ? amount : uzsToUsd(amount, rateE2));
  const shell = (n, ...x) => { err.hidden = true; fill(box, h('div', { class: 'head' }, h('h1', {}, 'Оплата долга')), steps(STEPS, n), x); };
  const step1 = async () => {
    const all = (await get('/api/customers')).filter(owes);
    const list = h('div', { class: 'picker', style: 'max-height:55vh' });
    const draw = () => { const f = all.filter((x) => matches(`${x.name} ${x.phone || ''}`, q.value)); fill(list, f.length ? f.map((x) => h('button', { onclick: () => { c = x; first(); step2(); } }, h('span', {}, x.name, x.phone && h('span', { class: 'muted' }, `, ${x.phone}`)), h('span', { class: 'bad strong nowrap' }, debtText(x)))) : h('div', { class: 'empty' }, all.length ? 'Никого не найдено' : 'Сейчас никто не должен.')); };
    const q = input({ type: 'search', placeholder: 'Имя или телефон', oninput: draw });
    shell(0, h('div', { class: 'card narrow' }, field('Кто платит? Выберите покупателя', q), list), h('div', { class: 'foot narrow' }, link('#/customers', 'Отмена')));
    draw(); q.focus();
  };
  const step2 = () => {
    state.dirty = true;
    const slot = h('div'), info = h('p', { class: 'muted' });
    const rateP = h('p', { class: 'hint' }), rateNote = () => { rateP.textContent = cur() !== debtCur ? `Пересчёт по сегодняшнему курсу: ${rateText(rateE2)}` : ''; };
    rateNote();
    let m;
    const show = () => { const n = cut(); info.textContent = Number.isNaN(n) || !n ? '' : `${cur() !== debtCur ? `Это ${cash(n, debtCur)}. ` : ''}Останется долг: ${cash(Math.max(0, owed() - n), debtCur)}`; info.className = n > owed() ? 'bad' : 'muted'; if (n > owed()) info.textContent = `Это больше долга. Долг: ${cash(owed(), debtCur)}`; };
    const draw = () => { m = moneyInput(cur(), amount, (n) => { amount = n; show(); }, { round: true }); fill(slot, h('div', { class: 'with' }, field(cur() === 'USD' ? 'Сколько платит, $' : 'Сколько платит, сум', m), h('button', { style: 'align-self:flex-end', onclick: () => { amount = full(); m.money = amount; show(); } }, 'Весь долг'))); show(); };
    draw();
    shell(1, h('div', { class: 'card narrow' }, h('p', {}, c.name, h('br'), 'Долг: ', h('span', { class: 'bad bigsum' }, debtText(c))),
      c.debt > 0 && c.debtUsd > 0 && [h('p', { class: 'hint' }, 'Какой долг отдаёт?'), h('div', { style: 'margin-bottom:14px' }, seg([['UZS', `В сумах: ${uzs(c.debt)}`], ['USD', `В долларах: ${usd(c.debtUsd)}`]], debtCur, (x) => { debtCur = x; method = x === 'USD' ? 'cash_usd' : 'cash_uzs'; amount = null; step2(); }))],
      h('p', { class: 'hint' }, 'Как платит?'), seg(Object.entries(MONEY), method, (x) => { if (curOf(x) !== cur()) amount = null; method = x; draw(); rateNote(); }),
      h('div', { style: 'max-width:440px;margin-top:16px' }, slot), info, rateP, err),
    h('div', { class: 'foot narrow' }, h('button', { onclick: step1 }, '← Назад'), h('div', { class: 'r' }, link('#/customers', 'Отмена'), action('Далее →', () => {
      need(amount, 'Сумма');
      if (!amount) throw new Error('Введите сумму оплаты.');
      if (cut() > owed()) throw new Error(`Сумма больше долга. Долг: ${cash(owed(), debtCur)}.`);
      step3();
    }, { err }))));
    m.focus();
  };
  const step3 = () => shell(2, h('div', { class: 'card narrow' }, facts(['Покупатель', c.name], ['Способ', METHODS[method]], ['Платит', h('span', { class: 'bigsum' }, cash(amount, cur()))], cur() !== debtCur && ['По курсу', `${cash(cut(), debtCur)} (1 $ = ${rateText(rateE2)})`], ['Долг был', cash(owed(), debtCur)], ['Долг останется', h('span', { class: 'strong' }, cash(owed() - cut(), debtCur))]),
    h('div', { class: 'grid2', style: 'margin-top:14px' }, whenField(when), field('Комментарий (необязательно)', comment)), err),
  h('div', { class: 'foot narrow' }, h('button', { onclick: step2 }, '← Назад'), action('Принять оплату', async () => {
    const r = await api('POST', '/api/payments', { requestId, customerId: c.id, debtCurrency: debtCur, rateE2, account: method, amount, occurredAt: when.value, comment: comment.value });
    toast(`Оплата ${r.number} принята: ${cash(amount, cur())}`); go(`#/customers/${c.id}`);
  }, { cls: 'primary big', err })));
  if (c && owes(c)) { first(); step2(); } else await step1();
  return box;
}
export const customers = (a, b) => (a === 'pay' ? payWizard(b && Number(b)) : a ? personPage('customers', Number(a)) : peopleList('customers'));
export const suppliers = (a) => (a ? personPage('suppliers', Number(a)) : peopleList('suppliers'));
