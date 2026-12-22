// Товары, склад, закупки.
import { h, fill, get, dateInput, dateField, api, dialog, table, field, input, select, seg, moneyInput, intInput, qtyInput, need, action, errBox, toast, head, link, go, uid, confirmBox, uzs, usd, cash, dt, usdToUzs, CATS, LOCS, METHODS, MONEY, TYPES, matches, debounce, state, whenInput, whenField } from './core.js';
import { opsList, productPicker } from './lists.js';

// ---------- характеристики и бренды ----------
const SPEC_NAME = { tire: 'Размер шины', battery: 'Характеристика аккумулятора', oil: 'Характеристика масла' };
function specFields(category, a = {}) {
  const t = (k, placeholder, dl) => { const el = input({ value: a[k] ?? '', placeholder }); if (dl) { const id = `dl-${k}`; el.setAttribute('list', id); el.dl = h('datalist', { id }, dl.map((x) => h('option', { value: x }))); } return el; };
  if (category === 'tire') { const size = t('size', '205/55 R16'); return { els: field('Размер', size, { wide: true, hint: 'Например: 205/55 R16' }), read: () => ({ size: size.value }) }; }
  if (category === 'battery') {
    const cap = intInput(a.capacity ?? '', null, { placeholder: '60' }), tech = t('tech', 'Например: AGM', ['Обычный', 'EFB', 'AGM', 'GEL']), dims = t('dims', '242×175×190 мм'), pol = t('polarity', 'Например: обратная', ['Прямая', 'Обратная']);
    return { els: [field('Ёмкость, А·ч', cap), field('Тип (необязательно)', tech), field('Размеры (необязательно)', dims), field('Полярность (необязательно)', pol), tech.dl, pol.dl], read: () => ({ capacity: need(cap.int, 'Ёмкость'), tech: tech.value, dims: dims.value, polarity: pol.value }) };
  }
  const type = select([['motor', 'Моторное'], ['transmission', 'Трансмиссионное']], a.oilType || 'motor'), visc = t('viscosity', '5W-30'), std = t('standard', 'API SN / ACEA C3'), vol = t('volume', '4');
  return { els: [field('Вид масла', type), field('Вязкость', visc), field('Объём, литров', vol), field('Стандарт (необязательно)', std)], read: () => ({ oilType: type.value, viscosity: visc.value, standard: std.value, volume: vol.value }) };
}
const specForm = (category, spec) => dialog(`${SPEC_NAME[category]}: ${spec ? 'изменить' : 'добавить'}`, (close) => {
  const f = specFields(category, spec?.attrs), err = errBox();
  return [h('div', { class: 'grid2' }, f.els), err, h('div', { class: 'foot' }, h('button', { onclick: () => close() }, 'Отмена'), action('Сохранить', async () => close(await api(spec ? 'PUT' : 'POST', `/api/specs${spec ? `/${spec.id}` : ''}`, { category, attrs: f.read() })), { err }))];
}, { small: true });
const brandForm = (category, brand) => dialog(brand ? 'Изменить бренд' : `Новый бренд: ${CATS[category].toLowerCase()}`, (close) => {
  const name = input({ value: brand?.name || '', maxLength: 60 }), err = errBox();
  return [field('Название бренда', name), err, h('div', { class: 'foot' }, h('button', { onclick: () => close() }, 'Отмена'), action('Сохранить', async () => close(await api(brand ? 'PUT' : 'POST', `/api/brands${brand ? `/${brand.id}` : ''}`, { category, name: name.value })), { err }))];
}, { small: true });

function catalogPage(kind) {
  const isB = kind === 'brands', body = h('div');
  let category = 'tire';
  const load = async () => {
    const rows = (await get(`/api/${kind}`)).filter((x) => x.category === category);
    const text = (x) => (isB ? x.name : x.label);
    const edit = async (x) => { if (await (isB ? brandForm : specForm)(category, x)) { toast('Сохранено'); load(); } };
    fill(body, h('p', {}, h('button', { class: 'primary', onclick: () => edit() }, isB ? 'Добавить бренд' : 'Добавить характеристику')),
      h('div', { class: 'narrow' }, table([{ t: isB ? 'Бренд' : SPEC_NAME[category], get: text }, { t: '', cls: 'act', get: (x) => [h('button', { class: 'slim', onclick: () => edit(x) }, 'Изменить'), action('Удалить', async () => {
        if (!(await confirmBox(`Удалить «${text(x)}»?`, 'Из списка для выбора запись исчезнет. Уже добавленные товары и прошлые операции не изменятся.', 'Да, удалить'))) return;
        await api('DELETE', `/api/${kind}/${x.id}`); toast('Удалено'); load();
      }, { cls: 'slim danger' })] }], rows)));
  };
  load().catch((e) => toast(e.message, 'e'));
  return h('div', {}, h('div', { class: 'head' }, link('#/products', '← К товарам'), h('h1', {}, isB ? 'Бренды' : 'Размеры и характеристики')), h('div', { style: 'margin-bottom:14px' }, seg(Object.entries(CATS), category, (c) => { category = c; load(); })), body);
}

// ---------- товары ----------
async function productForm(p) {
  let [brands, specs] = await Promise.all([get('/api/brands'), get('/api/specs')]);
  return dialog(p ? 'Изменить товар' : 'Новый товар', (close) => {
    let category = p?.category || 'tire';
    const err = errBox(), refs = h('div', { class: 'grid2 wide' }), requestId = uid();
    let brand, spec;
    const drawRefs = (b = p?.brandId, s = p?.specId) => {
      const opt = (list, cur, name, t) => [['', '— выберите —'], ...list.filter((x) => x.category === category).map((x) => [x.id, t(x)]), ...(cur && p && !list.some((x) => x.id === cur) ? [[cur, `${name} (удалено из списка)`]] : [])];
      spec = select(opt(specs, s, p?.spec, (x) => x.label), s); brand = select(opt(brands, b, p?.brand, (x) => x.name), b);
      const addBtn = (form, isSpec) => h('button', { type: 'button', onclick: async () => {
        const x = await form(category); if (!x) return;
        if (isSpec) { specs = await get('/api/specs'); drawRefs(brand.value, x.id); } else { brands = await get('/api/brands'); drawRefs(x.id, spec.value); }
      } }, 'Добавить новый');
      fill(refs, h('div', { class: 'wide' }, field(SPEC_NAME[category], h('div', { class: 'with' }, spec, addBtn(specForm, true)))), h('div', { class: 'wide' }, field('Бренд', h('div', { class: 'with' }, brand, addBtn(brandForm, false)))));
    };
    drawRefs();
    const model = input({ value: p?.model || '', maxLength: 80 }), min = intInput(p?.minStock ?? state.settings.defaultMinStock), desc = input({ value: p?.description || '', maxLength: 500 });
    const m = { buyUzs: moneyInput('UZS', p?.buyUzs), buyUsd: moneyInput('USD', p?.buyUsd), sellUzs: moneyInput('UZS', p?.sellUzs), sellUsd: moneyInput('USD', p?.sellUsd) };
    const startQty = { store: intInput(''), warehouse: intInput('') };
    const money = () => Object.fromEntries(Object.entries(m).map(([k, el]) => [k, need(el.money, 'Цена')]));
    let created = null;
    return [h('div', { class: 'grid2' }, !p && h('div', { class: 'wide' }, seg(Object.entries(CATS), category, (c) => { category = c; drawRefs(null, null); })), refs, field('Модель (необязательно)', model, { wide: true }),
      field('Цена закупки, сум', m.buyUzs), field('Цена закупки, $', m.buyUsd), field('Цена продажи, сум', m.sellUzs), field('Цена продажи, $', m.sellUsd), h('span', { class: 'hint wide' }, 'Достаточно указать цену в одной валюте. Курс доллара эти цены не меняет.'),
      field('Предупреждать, когда останется, шт.', min, { hint: '0 — не предупреждать' }), field('Описание (необязательно)', desc),
      !p && [field('Уже есть в магазине, шт.', startQty.store), field('Уже есть на складе, шт.', startQty.warehouse), h('span', { class: 'hint wide' }, 'Если товар уже лежит на полке, укажите количество. Из кассы за него ничего не спишется.')]), err,
    h('div', { class: 'foot' }, h('button', { onclick: () => close(created) }, 'Отмена'), action('Сохранить', async () => {
      const s = need(startQty.store.int, 'Уже есть в магазине') || 0, w = need(startQty.warehouse.int, 'Уже есть на складе') || 0, prices = money();
      if (!p && s + w > 0 && prices.buyUzs === null && prices.buyUsd === null) throw new Error('Чтобы записать остаток, укажите цену закупки: по ней считается прибыль.');
      const body = { category, brandId: Number(brand.value) || null, specId: Number(spec.value) || null, model: model.value, ...prices, minStock: need(min.int, 'Предупреждать') ?? 0, description: desc.value };
      const id = p?.id ?? created?.id;
      const r = await api(id ? 'PUT' : 'POST', `/api/products${id ? `/${id}` : ''}`, body);
      created = r;
      const currency = prices.buyUzs !== null ? 'UZS' : 'USD';
      for (const [location, qty] of [['store', s], ['warehouse', w]]) {
        if (qty > 0) await api('POST', '/api/purchases', { requestId: `${requestId}-${location}`, location, currency, account: 'none', comment: 'Начальный остаток', lines: [{ productId: r.id, qty, price: currency === 'USD' ? prices.buyUsd : prices.buyUzs }] });
      }
      toast(p ? 'Товар изменён' : 'Товар добавлен'); close(r);
    }, { err }))];
  });
}
const prices = (a, b) => (a === null && b === null ? null : [a !== null && h('div', {}, uzs(a)), b !== null && h('div', {}, usd(b))]);
async function productList() {
  const rows = await get('/api/products');
  const body = h('div', { class: 'goods' });
  let cat = '';
  const q = input({ type: 'search', placeholder: 'Например: 205/55 Michelin', oninput: () => draw() });
  const draw = () => fill(body, table([{ t: 'Товар', get: (p) => [p.name, p.description && h('div', { class: 'small muted' }, p.description)] }, { t: 'Закупка', cls: 'n', get: (p) => prices(p.buyUzs, p.buyUsd) }, { t: 'Продажа', cls: 'n', get: (p) => prices(p.sellUzs, p.sellUsd) }, { t: 'Магазин', cls: 'n', get: (p) => p.qtyStore }, { t: 'Склад', cls: 'n', get: (p) => p.qtyWarehouse },
    { t: 'Всего', cls: 'n', get: (p) => [h('span', { class: 'strong' }, p.qty), p.low && h('div', {}, h('span', { class: 'tag bad' }, 'мало'))] },
    { t: '', cls: 'act', get: (p) => [h('button', { class: 'slim', onclick: async () => { if (await productForm(p)) go('#/products'); } }, 'Изменить'), action('Удалить', async () => {
      if (!(await confirmBox('Удалить товар?', [p.name, 'Товар исчезнет из списка. Прошлые продажи и отчёты не изменятся. Перед удалением программа сохранит резервную копию.'], 'Да, удалить'))) return;
      await api('DELETE', `/api/products/${p.id}`); toast('Товар удалён'); go('#/products');
    }, { cls: 'slim danger' })] }], rows.filter((p) => (!cat || p.category === cat) && matches(p.name, q.value)), { empty: rows.length ? 'Ничего не найдено' : 'Товаров пока нет. Нажмите «Добавить товар».' }));
  draw();
  return h('div', {}, head('Товары', h('button', { class: 'primary', onclick: async () => { if (await productForm()) go('#/products'); } }, 'Добавить товар'), link('#/products/brands', 'Бренды'), link('#/products/specs', 'Размеры и характеристики')),
    h('div', { class: 'row', style: 'margin-bottom:12px' }, h('div', { style: 'flex:1;min-width:240px;max-width:460px' }, field('Поиск', q)), seg([['', 'Все'], ...Object.entries(CATS)], '', (c) => { cat = c; draw(); })), body);
}
export const products = (a) => (a === 'brands' || a === 'specs' ? catalogPage(a) : productList());

// ---------- склад ----------
export function stockTable(rows, { value = true } = {}) {
  return table([{ t: 'Товар', get: (r) => r.name }, { t: 'Магазин', cls: 'n', get: (r) => r.qtyStore }, { t: 'Склад', cls: 'n', get: (r) => r.qtyWarehouse }, { t: 'Всего', cls: 'n', get: (r) => [h('span', { class: 'strong' }, r.qtyStore + r.qtyWarehouse), r.low && h('span', { class: 'tag bad', style: 'margin-left:8px' }, `мало, нужно больше ${r.minStock}`)] },
    ...(value ? [{ t: 'Средняя себестоимость', cls: 'n', get: (r) => (r.qtyStore + r.qtyWarehouse ? uzs(Math.round(r.avgCostT / 100)) : null) }, { t: 'Стоимость', cls: 'n', get: (r) => uzs(r.valueUzs) }] : [])], rows, { empty: 'Товаров нет' });
}
export function movesList() {
  const f = { offset: 0 }, body = h('div'), limit = 50;
  const load = async () => {
    try {
      const r = await get('/api/movements', { ...f, limit });
      fill(body, table([{ t: 'Дата и время', cls: 'nowrap', get: (m) => dt(m.occurredAt) }, { t: 'Операция', cls: 'nowrap', get: (m) => `${TYPES[m.type]} ${m.number}` }, { t: 'Товар', get: (m) => m.name }, { t: 'Место', get: (m) => LOCS[m.location] }, { t: 'Изменение', cls: 'n', get: (m) => h('span', { class: m.qty > 0 ? 'ok strong' : 'bad strong' }, `${m.qty > 0 ? '+' : '−'}${Math.abs(m.qty)}`) }, { t: 'Стало', cls: 'n', get: (m) => m.balance }], r.rows, { empty: 'Движений нет', onrow: (m) => go(`#/op/${m.opId}`) }),
        r.total > limit && h('div', { class: 'pager' }, h('button', { disabled: !f.offset, onclick: () => { f.offset -= limit; load(); } }, '← Новее'), `${f.offset + 1}–${Math.min(f.offset + limit, r.total)} из ${r.total}`, h('button', { disabled: f.offset + limit >= r.total, onclick: () => { f.offset += limit; load(); } }, 'Старее →')));
    } catch (e) { fill(body, h('div', { class: 'err' }, e.message)); }
  };
  const set = (k) => (x) => { f[k] = x; f.offset = 0; load(); }, typed = debounce(set('q'));
  const date = (k, label) => dateInput('', set(k), { label });
  load();
  return h('div', {}, h('div', { class: 'row', style: 'margin-bottom:12px' }, h('div', { style: 'flex:1;min-width:220px' }, field('Поиск товара', input({ type: 'search', oninput: (e) => typed(e.target.value) }))), field('Место', select([['', 'Везде'], ...Object.entries(LOCS)], '', set('location'))), dateField('С даты', date('from', 'С даты')), dateField('По дату', date('to', 'По дату'))), body);
}
async function stockPage() {
  const body = h('div');
  const r = await get('/api/reports/stock');
  const show = (t) => {
    if (t === 'moves') return fill(body, movesList());
    let where = 'all';
    const out = h('div'), q = input({ type: 'search', oninput: () => draw() });
    const draw = () => fill(out, stockTable(r.rows.filter((x) => matches(x.name, q.value) && (where === 'all' || (where === 'store' ? x.qtyStore > 0 : where === 'warehouse' ? x.qtyWarehouse > 0 : x.low))), { value: false }));
    draw();
    fill(body, h('div', { class: 'row', style: 'margin-bottom:12px' }, h('div', { style: 'flex:1;min-width:220px;max-width:460px' }, field('Поиск товара', q)), seg([['all', 'Все товары'], ['store', 'Есть в магазине'], ['warehouse', 'Есть на складе'], ['low', `Заканчиваются (${r.lowCount})`]], 'all', (x) => { where = x; draw(); })), out);
  };
  show('rest');
  return h('div', {}, head('Склад', link('#/stock/transfer', 'Переместить товар', 'primary')), h('div', { style: 'margin-bottom:14px' }, seg([['rest', 'Остатки'], ['moves', 'История движения']], 'rest', show)), body);
}
async function transferForm() {
  const list = await get('/api/products'), err = errBox(), requestId = uid(), when = whenInput(), comment = input({ maxLength: 500 });
  let from = 'warehouse', product = null, qty = 1;
  const to = () => (from === 'store' ? 'warehouse' : 'store'), has = () => (from === 'store' ? product.qtyStore : product.qtyWarehouse), chosen = h('div');
  const picker = productPicker(list, { location: from, onpick: (p) => { product = p; qty = 1; state.dirty = true; draw(); } });
  const draw = () => { picker.hidden = !!product; fill(chosen, product && [h('p', { class: 'hint' }, 'Товар'), h('div', { class: 'row mid' }, h('span', { class: 'strong' }, product.name), h('button', { class: 'slim', onclick: () => { product = null; draw(); } }, 'Выбрать другой')), h('p', { class: has() ? 'muted' : 'bad', style: 'margin-top:8px' }, `${LOCS[from]}: есть ${has()} шт.`), h('div', { class: 'f' }, h('span', { class: 'hint' }, 'Количество'), qtyInput(qty, (n) => { qty = n; }))]); };
  draw();
  return h('div', {}, head('Переместить товар'), h('div', { class: 'card narrow' }, h('p', { class: 'hint' }, 'Откуда и куда'), h('div', { style: 'margin-bottom:16px' }, seg([['warehouse', 'Со склада → в магазин'], ['store', 'Из магазина → на склад']], from, (x) => { from = x; picker.setLocation(x); draw(); })), picker, chosen,
    h('div', { class: 'grid2', style: 'margin-top:16px' }, whenField(when), field('Комментарий (необязательно)', comment)), err),
  h('div', { class: 'foot narrow' }, link('#/stock', 'Отмена'), action('Переместить', async () => {
    if (!product) throw new Error('Выберите товар.');
    if (!Number.isInteger(qty) || qty < 1) throw new Error('Укажите количество.');
    if (qty > has()) throw new Error(`Столько нет. ${LOCS[from]}: есть только ${has()} шт.`);
    const r = await api('POST', '/api/transfers', { requestId, from, to: to(), lines: [{ productId: product.id, qty }], occurredAt: when.value, comment: comment.value });
    toast(`${r.number}: перемещено ${qty} шт.`); go('#/stock');
  }, { cls: 'primary big', err })));
}
export const stock = (a) => (a === 'transfer' ? transferForm() : stockPage());

// ---------- закупки ----------
async function purchaseForm(id) {
  const [list, suppliers, old] = await Promise.all([get('/api/products'), get('/api/suppliers'), id ? get(`/api/operations/${id}`) : null]);
  const err = errBox(), requestId = uid(), when = whenInput(old?.occurredAt), comment = input({ value: old?.comment || '', maxLength: 500 });
  const known = new Map(list.map((p) => [p.id, p]));
  let location = old?.location ?? 'store', currency = old?.currency ?? 'UZS', account = old?.method ?? 'cash_uzs';
  const lines = (old?.lines || []).map((l) => ({ productId: l.productId, name: l.name, qty: l.qty, price: l.price }));
  const rate = moneyInput('USD', old?.rateE2 ?? state.settings.rateE2, () => count());
  const tbl = h('div'), sum = h('span', { class: 'bigsum' }), payBox = h('div'), sup = select([['', 'Не указан'], ...suppliers.map((s) => [s.id, s.name]), ...(old?.supplierId && !suppliers.some((s) => s.id === old.supplierId) ? [[old.supplierId, old.supplierName]] : [])], old?.supplierId);
  const own = (p) => (currency === 'USD' ? p?.buyUsd : p?.buyUzs) ?? null;
  const count = () => { const t = lines.reduce((n, l) => n + (l.qty || 0) * (l.price || 0), 0); sum.textContent = Number.isNaN(t) ? '—' : currency === 'USD' ? `${usd(t)}${rate.money ? ` (${uzs(usdToUzs(t, rate.money))})` : ''}` : uzs(lines.reduce((n, l) => n + Math.round(((l.qty || 0) * (l.price || 0)) / 1000) * 1000, 0)); };
  const draw = () => {
    fill(tbl, lines.length ? h('div', { class: 'scroll lines' }, h('table', {}, h('thead', {}, h('tr', {}, ['Товар', 'Количество', `Цена закупки за штуку, ${currency === 'USD' ? '$' : 'сум'}`, ''].map((x) => h('th', {}, x)))), h('tbody', {}, lines.map((l, i) => h('tr', {}, h('td', {}, l.name), h('td', {}, qtyInput(l.qty, (n) => { l.qty = n; count(); })), h('td', {}, h('div', { style: 'max-width:190px' }, moneyInput(currency, l.price, (n) => { l.price = n; count(); }, { 'aria-label': 'Цена закупки' }))), h('td', {}, h('button', { class: 'slim danger', onclick: () => { lines.splice(i, 1); draw(); } }, 'Убрать'))))))) : h('div', { class: 'scroll empty' }, 'Выберите товар из списка выше.'));
    fill(payBox, field('Чем оплачено', select([...Object.entries(MONEY), ['none', 'Не списывать из кассы']], account, (x) => { account = x; })));
    count();
  };
  draw();
  return h('div', {}, head(id ? `Изменение закупки ${old.number}` : 'Новая закупка'), h('div', { class: 'card' }, h('div', { class: 'row mid', style: 'margin-bottom:12px' }, 'Куда принять:', seg(Object.entries(LOCS), location, (x) => { location = x; }), h('span', { style: 'margin-left:14px' }, 'Валюта закупки:'), seg([['UZS', 'Сумы'], ['USD', 'Доллары']], currency, (c) => { currency = c; if (account !== 'none') account = c === 'USD' ? 'cash_usd' : 'cash_uzs'; for (const l of lines) l.price = own(known.get(l.productId)); draw(); })),
    productPicker(list, { onpick: (p) => { state.dirty = true; if (lines.some((l) => l.productId === p.id)) return toast('Этот товар уже добавлен ниже.', 'w'); lines.push({ productId: p.id, name: p.name, qty: 1, price: own(p) }); draw(); } }),
    h('p', { class: 'hint', style: 'margin-top:8px' }, 'Нет нужного товара? ', h('button', { class: 'slim', onclick: async () => { const p = await productForm(); if (!p) return; const x = await get(`/api/products/${p.id}`); list.push(x); known.set(x.id, x); lines.push({ productId: x.id, name: x.name, qty: 1, price: own(x) }); draw(); } }, 'Добавить новый товар'))), tbl,
  h('div', { class: 'card' }, h('div', { class: 'grid2' }, payBox, field('Поставщик (необязательно)', sup), field('Курс доллара, сум', rate), whenField(when), field('Комментарий (необязательно)', comment, { wide: true }))), err,
  h('div', { class: 'foot' }, link(id ? `#/op/${id}` : '#/purchases', 'Отмена'), h('div', { class: 'r' }, 'Итого:', sum, action(id ? 'Сохранить изменения' : 'Принять товар', async () => {
    if (!lines.length) throw new Error('Добавьте хотя бы один товар.');
    for (const l of lines) { if (!Number.isInteger(l.qty) || l.qty < 1) throw new Error(`«${l.name}»: укажите количество.`); if (l.price === null || Number.isNaN(l.price)) throw new Error(`«${l.name}»: укажите цену закупки.`); }
    if (id && !(await confirmBox('Сохранить изменения в закупке?', 'Остатки, касса и прибыль по этому товару будут пересчитаны. Перед этим программа сохранит резервную копию.', 'Сохранить', { danger: false }))) return;
    const r = await api(id ? 'PUT' : 'POST', `/api/purchases${id ? `/${id}` : ''}`, { requestId, location, currency, account, rateE2: need(rate.money, 'Курс доллара'), supplierId: Number(sup.value) || null, occurredAt: when.value, comment: comment.value, lines: lines.map(({ productId, qty, price }) => ({ productId, qty, price })) });
    toast(`Закупка ${r.number} ${id ? 'изменена' : 'записана, товар добавлен'}`); go(`#/op/${r.id}`);
  }, { cls: 'primary big', err }))));
}
export const purchases = (a, b) => (a === 'new' ? purchaseForm() : a === 'edit' ? purchaseForm(Number(b)) : h('div', {}, head('Закупки', link('#/purchases/new', 'Новая закупка', 'primary')), opsList({ fixed: { type: 'purchase' }, search: 'Поиск: номер, товар или поставщик', empty: 'Закупок пока нет. Нажмите «Новая закупка».', columns: [
  { t: 'Номер и дата', cls: 'nowrap', get: (o) => [o.number, h('div', { class: 'small muted' }, dt(o.occurredAt))] }, { t: 'Товары', get: (o) => o.items }, { t: 'Поставщик', get: (o) => o.supplierName }, { t: 'Принято в', get: (o) => LOCS[o.location] }, { t: 'Оплата', get: (o) => METHODS[o.method] || 'Без списания' }, { t: 'Сумма', cls: 'n', get: (o) => cash(o.totalUsd ?? o.totalUzs, o.currency) }] })));
