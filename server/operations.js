// Все операции, которые меняют склад, деньги или долги. Каждая функция вызывается
// внутри одной транзакции базы данных: либо записывается всё, либо ничего.
import { UserError, notFound } from './errors.js';
import { ACCOUNTS, fmtMoney, fmtUsd, fmtUzs, mulDiv, roundUzs, usdToUzs, uzsToUsd, UZS_STEP } from './money.js';
import { rebuildProducts, LOCATIONS } from './stock.js';
import { getCustomer, getProduct, getSettings, saveCustomer } from './catalog.js';
import { lower } from './db.js';
import * as v from './validate.js';

const PREFIX = { sale: 'SALE', purchase: 'PURCHASE', expense: 'EXPENSE', return: 'RETURN', payment: 'PAYMENT', transfer: 'TRANSFER', exchange: 'EXCHANGE', income: 'INCOME' };
const ACC = Object.keys(ACCOUNTS);
const LOC = Object.keys(LOCATIONS);
const DEBTS = { debt: 'UZS', debt_usd: 'USD' };
const METHODS = [...ACC, ...Object.keys(DEBTS)];
const addDebt = (db, opId, customerId, currency, amount, uzs) => db.insert('debt_entries', { op_id: opId, customer_id: customerId, currency, amount, amount_uzs: uzs });
const fail = (msg, code, extra = {}) => { throw new UserError(msg, { status: 409, code, ...extra }); };

function nextNumber(db, type) {
  const { last } = db.get('INSERT INTO counters(type,last) VALUES(?,1) ON CONFLICT(type) DO UPDATE SET last=last+1 RETURNING last', type);
  return `${PREFIX[type]}-${String(last).padStart(4, '0')}`;
}
function rateFor(db, body, old) {
  if (body.rateE2 !== undefined && body.rateE2 !== null) return v.rate(body.rateE2);
  const r = old?.rate_e2 ?? getSettings(db).rateE2;
  if (!r) fail('Сначала укажите курс доллара в разделе «Настройки».', 'no_rate');
  return r;
}
function createOp(db, type, body, fields) {
  const requestId = v.text(body.requestId, 'Код запроса', { max: 64 });
  return db.insert('operations', { type, number: nextNumber(db, type), request_id: requestId, created_at: v.localIso(), ...fields });
}
// Повторное нажатие кнопки не создаёт вторую операцию.
export function findRepeated(db, type, body) {
  if (!body?.requestId) return null;
  const op = db.get('SELECT id, type FROM operations WHERE request_id=?', String(body.requestId));
  if (op && op.type !== type) fail('Операция уже записана.', 'repeated');
  return op ? getOperation(db, op.id) : null;
}
export function getOp(db, id, type) {
  const op = db.get('SELECT * FROM operations WHERE id=? AND deleted_at IS NULL', id);
  if (!op || (type && op.type !== type)) throw notFound('Операция не найдена');
  return op;
}

export function balances(db, until = null) {
  const r = Object.fromEntries(ACC.map((a) => [a, 0]));
  const rows = until
    ? db.all('SELECT account, SUM(amount) s FROM money_entries m JOIN operations o ON o.id=m.op_id WHERE o.deleted_at IS NULL AND o.occurred_at<=? GROUP BY account', until)
    : db.all('SELECT account, SUM(amount) s FROM money_entries m JOIN operations o ON o.id=m.op_id WHERE o.deleted_at IS NULL GROUP BY account');
  for (const x of rows) r[x.account] = x.s;
  return r;
}
const money = (db, opId, account, amount, amountUzs) => { if (amount) db.insert('money_entries', { op_id: opId, account, amount, amount_uzs: amountUzs }); };

// Не даём потратить больше, чем есть. soft — для правки/удаления продаж: разрешаем, но предупреждаем.
function guardMoney(db, fn, { soft = false } = {}) {
  const before = balances(db);
  const result = fn();
  const after = balances(db);
  const warnings = [];
  for (const a of ACC) {
    if (after[a] < 0 && after[a] < before[a]) {
      const { name, currency } = ACCOUNTS[a];
      if (!soft) {
        fail(`Не хватает денег: «${name}». Сейчас там ${fmtMoney(before[a], currency)}, а нужно ${fmtMoney(before[a] - after[a], currency)}. Выберите другой способ оплаты или сначала внесите деньги в разделе «Финансы».`, 'money');
      }
      warnings.push(`Остаток «${name}» стал отрицательным: ${fmtMoney(after[a], currency)}. Эти деньги уже были потрачены. Проверьте кассу в разделе «Финансы».`);
    }
  }
  return { result, warnings };
}
function guardDebt(db, customerIds) {
  for (const id of new Set(customerIds.filter(Boolean))) {
    const c = getCustomer(db, id);
    if (c.debt < 0 || c.debtUsd < 0) fail(`Покупатель «${c.name}» уже погасил этот долг: получится переплата ${c.debt < 0 ? fmtUzs(-c.debt) : fmtUsd(-c.debtUsd)}. Сначала удалите лишнюю оплату долга в разделе «Покупатели».`, 'debt');
  }
}
const productIdsOf = (db, opId) => db.all('SELECT DISTINCT product_id FROM op_lines WHERE op_id=?', opId).map((x) => x.product_id);

// Сумма строк в разных валютах: доллары складываются точно и переводятся в сумы один раз.
function toUzsLines(lines, rateE2) {
  let cents = 0, done = 0, uzs = 0;
  for (const l of lines) {
    if (l.currency === 'USD') {
      cents += l.net;
      const upTo = usdToUzs(cents, rateE2);
      l.net_uzs = upTo - done;
      done = upTo;
    } else { l.net_uzs = l.net; uzs += l.net; }
  }
  const total = uzs + done;
  if (total > v.MAX_UZS) throw new UserError('Слишком большая сумма. Проверьте количество и цены.');
  return { total, cents };
}
const snapshot = (p) => ({ product_id: p.id, category: p.category, product_name: p.name, spec_label: p.spec });
const liveProduct = (db, id, allowDeleted) => {
  const p = getProduct(db, v.id(id, 'Товар'));
  if (p.deleted && !allowDeleted) throw notFound(`Товар «${p.name}» удалён`);
  return p;
};
const qtyOf = (x) => v.int(x, 'Количество', { min: 1, max: 100000 });

// ---------- продажа ----------
function buildSale(db, body, old) {
  const location = v.oneOf(body.location, LOC, 'Откуда продаём');
  const rateE2 = rateFor(db, body, old);
  const oldLines = old ? new Map(db.all('SELECT * FROM op_lines WHERE op_id=?', old.id).map((l) => [l.id, l])) : new Map();
  const seen = new Set();
  const lines = v.list(body.lines, 'Товары').map((x) => {
    const prev = x.id ? oldLines.get(x.id) : null;
    if (x.id && (!prev || seen.has(x.id))) throw new UserError('Продажа уже изменилась. Откройте её заново.', { status: 409 });
    if (prev) seen.add(x.id);
    const p = liveProduct(db, x.productId, prev?.product_id === x.productId);
    const qty = qtyOf(x.qty);
    const currency = v.currency(x.currency);
    const price = v.amount(x.price, currency, 'Цена', { min: 0 });
    const type = x.discountType || null;
    if (type) v.oneOf(type, ['amount', 'percent'], 'Скидка');
    const value = type ? v.int(x.discountValue ?? 0, 'Скидка', { min: 0, max: type === 'percent' ? 10000 : v.MAX_UZS }) : 0;
    const gross = qty * price;
    if (gross > v.MAX_UZS) throw new UserError('Слишком большая сумма. Проверьте количество и цену.');
    const discount = type === 'percent' ? mulDiv(gross, value, 10000) : value;
    if (discount > gross) throw new UserError(`Скидка больше стоимости товара «${p.name}».`, { field: 'Скидка' });
    // Снимок названия сохраняется прежним, если товар в строке не менялся.
    const snap = prev && prev.product_id === p.id
      ? { product_id: p.id, category: prev.category, product_name: prev.product_name, spec_label: prev.spec_label } : snapshot(p);
    const net = currency === 'UZS' ? roundUzs(gross - discount) : gross - discount;
    return { id: prev?.id ?? null, ...snap, qty, currency, price, discount_type: value ? type : null, discount_value: value, discount, net };
  });
  const { total, cents } = toUzsLines(lines, rateE2);
  return { location, rateE2, lines, total, cents, oldLines };
}
export function quoteSale(db, body) {
  const old = body.saleId ? getOp(db, v.id(body.saleId, 'Продажа'), 'sale') : null;
  const s = buildSale(db, body, old);
  const uzsPart = s.lines.reduce((n, l) => n + (l.currency === 'UZS' ? l.net : 0), 0);
  return {
    totalUzs: s.total, rateE2: s.rateE2,
    // Ровно столько долларов, сколько в ценниках, если всё посчитано в долларах.
    totalUsd: uzsPart === 0 ? s.cents : uzsToUsd(s.total, s.rateE2),
    lines: s.lines.map((l) => ({ currency: l.currency, net: l.net, netUzs: l.net_uzs, discount: l.discount })),
  };
}
function buildPayments(body, total, rateE2) {
  const seen = new Set();
  const pays = (body.payments ?? []).map((p) => {
    const method = v.oneOf(p?.method, METHODS, 'Способ оплаты');
    if (seen.has(method)) throw new UserError('Один способ оплаты указан дважды.');
    seen.add(method);
    if (method === 'cash_usd' || method === 'debt_usd') {
      const amount = v.amount(p.amount, 'USD', 'Сумма оплаты');
      return { method, amount, uzs: usdToUzs(amount, rateE2) };
    }
    const amount = roundUzs(v.amount(p.amount, 'UZS', 'Сумма оплаты'));
    return { method, amount, uzs: amount };
  }).filter((p) => p.amount > 0);
  const paid = pays.reduce((n, p) => n + p.uzs, 0);
  if (paid < total) throw new UserError(`Оплата меньше суммы продажи: не хватает ${fmtUzs(total - paid)}.`, { code: 'payment' });
  if (paid > total) throw new UserError(`Оплата больше суммы продажи: лишние ${fmtUzs(paid - total)}.`, { code: 'payment' });
  return pays;
}
function customerFor(db, body, needed, old) {
  if (body.customerId) {
    const c = getCustomer(db, v.id(body.customerId, 'Покупатель'));
    if (c.deleted_at && old?.customer_id !== c.id) throw notFound('Покупатель не найден');
    return c;
  }
  const name = body.customer && v.text(body.customer.name, 'Имя покупателя', { max: 100 });
  if (name) {
    const phone = (body.customer.phone || '').replace(/\D/g, '');
    const same = db.all('SELECT id, name, phone FROM customers WHERE deleted_at IS NULL').find((c) => lower(c.name) === lower(name) && (c.phone || '').replace(/\D/g, '') === phone);
    return same ? getCustomer(db, same.id) : saveCustomer(db, body.customer);
  }
  if (needed) throw new UserError('Для продажи в долг укажите покупателя.', { code: 'customer', field: 'Покупатель' });
  return null;
}

export function saveSale(db, body, id = null) {
  const old = id ? getOp(db, id, 'sale') : null;
  const s = buildSale(db, body, old);
  const pays = buildPayments(body, s.total, s.rateE2);
  const debt = pays.find((p) => DEBTS[p.method]);
  const customer = customerFor(db, body, !!debt, old);
  const returns = old ? db.all("SELECT * FROM operations WHERE source_op_id=? AND type='return' AND deleted_at IS NULL", id) : [];
  const fields = {
    occurred_at: old && !body.occurredAt ? old.occurred_at : v.dateTime(body.occurredAt), rate_e2: s.rateE2, location: s.location,
    total_uzs: s.total, currency: 'UZS', customer_id: customer?.id ?? null,
    customer_name: customer ? (old?.customer_id === customer.id ? old.customer_name : customer.name) : null,
    customer_phone: customer ? (old?.customer_id === customer.id ? old.customer_phone : customer.phone) : null,
    comment: v.text(body.comment, 'Комментарий', { max: 500 }),
  };
  const touched = old ? productIdsOf(db, id) : [];

  const { warnings } = guardMoney(db, () => {
    if (old) {
      for (const l of s.oldLines.values()) {
        const back = db.get('SELECT COALESCE(SUM(l.qty),0) qty, COALESCE(SUM(l.net_uzs),0) uzs FROM op_lines l JOIN operations o ON o.id=l.op_id WHERE l.source_line_id=? AND o.deleted_at IS NULL', l.id);
        const cur = s.lines.find((x) => x.id === l.id);
        if (back.qty > 0) {
          if (!cur || cur.product_id !== l.product_id || cur.qty < back.qty) fail(`По товару «${l.product_name}» уже оформлен возврат: ${back.qty} шт. Его нельзя убрать из продажи или уменьшить количество ниже ${back.qty}. Сначала удалите возврат.`, 'has_return');
          if (cur.net_uzs < back.uzs) fail(`По товару «${l.product_name}» уже возвращено ${fmtUzs(back.uzs)}. Новая стоимость не может быть меньше.`, 'has_return');
        }
        if (!cur) db.run('DELETE FROM op_lines WHERE id=?', l.id);
      }
      db.update('operations', id, { ...fields, updated_at: v.localIso() });
      db.run('DELETE FROM money_entries WHERE op_id=?', id);
      db.run('DELETE FROM debt_entries WHERE op_id=?', id);
      for (const r of returns) {
        if (r.occurred_at < fields.occurred_at) fail(`Дата продажи не может быть позже возврата ${r.number}.`, 'order');
        const hasDebt = db.get('SELECT 1 x FROM debt_entries WHERE op_id=?', r.id);
        if (hasDebt && !customer) fail(`Возврат ${r.number} уменьшил долг покупателя, поэтому покупателя нельзя убрать.`, 'has_return');
        if (hasDebt) db.run('UPDATE debt_entries SET customer_id=? WHERE op_id=?', customer.id, r.id);
        db.update('operations', r.id, { customer_id: fields.customer_id, customer_name: fields.customer_name, customer_phone: fields.customer_phone });
      }
    } else id = createOp(db, 'sale', body, fields);
    for (const { id: lineId, ...l } of s.lines) {
      if (lineId) db.update('op_lines', lineId, l);
      else db.insert('op_lines', { op_id: id, ...l });
    }
    for (const p of pays) {
      if (DEBTS[p.method]) addDebt(db, id, customer.id, DEBTS[p.method], p.amount, p.uzs);
      else money(db, id, p.method, p.amount, p.uzs);
    }
    rebuildProducts(db, [...touched, ...s.lines.map((l) => l.product_id)]);
    guardDebt(db, [old?.customer_id, customer?.id]);
  }, { soft: !!old });
  return { ...getOperation(db, id), warnings };
}

// ---------- возврат ----------
export function saleReturnState(db, saleId) {
  return db.all(
    `SELECT l.*, COALESCE((SELECT SUM(r.qty) FROM op_lines r JOIN operations o ON o.id=r.op_id WHERE r.source_line_id=l.id AND o.deleted_at IS NULL),0) back_qty,
       COALESCE((SELECT SUM(r.net) FROM op_lines r JOIN operations o ON o.id=r.op_id WHERE r.source_line_id=l.id AND o.deleted_at IS NULL),0) back_net,
       COALESCE((SELECT SUM(r.net_uzs) FROM op_lines r JOIN operations o ON o.id=r.op_id WHERE r.source_line_id=l.id AND o.deleted_at IS NULL),0) back_uzs
     FROM op_lines l WHERE l.op_id=? ORDER BY l.id`, saleId);
}
function buildReturn(db, body) {
  const sale = getOp(db, v.id(body.saleId, 'Продажа'), 'sale');
  const state = new Map(saleReturnState(db, sale.id).map((l) => [l.id, l]));
  const seen = new Set();
  const lines = v.list(body.lines, 'Товары для возврата').map((x) => {
    const l = state.get(x.lineId);
    if (!l || seen.has(x.lineId)) throw new UserError('Товар не найден в этой продаже.');
    seen.add(x.lineId);
    const qty = qtyOf(x.qty);
    const left = l.qty - l.back_qty;
    if (qty > left) fail(`Нельзя вернуть ${qty} шт. «${l.product_name}»: можно вернуть не больше ${left} шт.`, 'return_qty');
    const upTo = l.back_qty + qty;
    const net_uzs = Math.max(0, mulDiv(l.net_uzs, upTo, l.qty * UZS_STEP) * UZS_STEP - l.back_uzs);
    const net = l.currency === 'USD' ? Math.max(0, mulDiv(l.net, upTo, l.qty) - l.back_net) : net_uzs;
    return { product_id: l.product_id, category: l.category, product_name: l.product_name, spec_label: l.spec_label, qty, currency: l.currency, price: l.price, net, net_uzs, source_line_id: l.id };
  });
  const totalUzs = lines.reduce((n, l) => n + l.net_uzs, 0);
  // Доллары возвращаются по курсу самой продажи, чтобы вернуть столько же, сколько заплатили.
  const totalUsd = lines.reduce((n, l) => n + (l.currency === 'USD' ? l.net : 0), 0)
    + uzsToUsd(lines.reduce((n, l) => n + (l.currency === 'UZS' ? l.net_uzs : 0), 0), sale.rate_e2);
  return { sale, lines, totalUzs, totalUsd };
}
export function quoteReturn(db, body) {
  const { totalUzs, totalUsd, sale } = buildReturn(db, body);
  const c = sale.customer_id ? getCustomer(db, sale.customer_id) : { debt: 0, debtUsd: 0 };
  return { totalUzs, totalUsd, rateE2: sale.rate_e2, debt: c.debt, debtUsd: c.debtUsd };
}
export function createReturn(db, body) {
  const r = buildReturn(db, body);
  const method = v.oneOf(body.method, METHODS, 'Как вернуть деньги');
  const occurred = v.dateTime(body.occurredAt);
  if (occurred < r.sale.occurred_at) fail('Возврат не может быть раньше самой продажи. Проверьте дату.', 'order');
  const usdBack = method === 'cash_usd' || method === 'debt_usd';
  if (DEBTS[method]) {
    if (!r.sale.customer_id) fail('В этой продаже не указан покупатель, поэтому уменьшить долг нельзя.', 'debt');
    const { debt, debtUsd } = getCustomer(db, r.sale.customer_id);
    // при нескольких частичных возвратах округление может дать лишние центы — не больше цента на возврат
    if (usdBack && debtUsd > 0 && r.totalUsd > debtUsd && r.totalUsd - debtUsd <= 5) r.totalUsd = debtUsd;
    if (usdBack ? r.totalUsd > debtUsd : r.totalUzs > debt) fail(`Долг покупателя ${usdBack ? fmtUsd(debtUsd) : fmtUzs(debt)} — меньше суммы возврата. Выберите другой способ.`, 'debt');
  }
  let id;
  guardMoney(db, () => {
    id = createOp(db, 'return', body, {
      occurred_at: occurred, rate_e2: r.sale.rate_e2, location: r.sale.location, total_uzs: r.totalUzs, total_usd: usdBack ? r.totalUsd : null,
      currency: usdBack ? 'USD' : 'UZS', customer_id: r.sale.customer_id, customer_name: r.sale.customer_name, customer_phone: r.sale.customer_phone,
      source_op_id: r.sale.id, method, comment: v.text(body.comment, 'Комментарий', { max: 500 }),
    });
    for (const l of r.lines) db.insert('op_lines', { op_id: id, ...l });
    if (DEBTS[method]) { const n = usdBack ? r.totalUsd : r.totalUzs; if (n) addDebt(db, id, r.sale.customer_id, DEBTS[method], -n, -r.totalUzs); }
    else if (method === 'cash_usd') money(db, id, method, -r.totalUsd, -r.totalUzs);
    else money(db, id, method, -r.totalUzs, -r.totalUzs);
    rebuildProducts(db, r.lines.map((l) => l.product_id));
  });
  return getOperation(db, id);
}

// ---------- закупка ----------
export function savePurchase(db, body, id = null) {
  const old = id ? getOp(db, id, 'purchase') : null;
  const oldLines = old ? db.all('SELECT * FROM op_lines WHERE op_id=?', id) : [];
  const location = v.oneOf(body.location, LOC, 'Куда принять');
  const rateE2 = rateFor(db, body, old);
  const currency = v.currency(body.currency);
  const account = v.oneOf(body.account, [...ACC, 'none'], 'Чем оплачено');
  const lines = v.list(body.lines, 'Товары').map((x) => {
    const prev = oldLines.find((l) => l.product_id === x.productId);
    const p = liveProduct(db, x.productId, !!prev);
    const qty = qtyOf(x.qty);
    const price = v.amount(x.price, currency, 'Цена закупки', { min: 0 });
    if (qty * price > v.MAX_UZS) throw new UserError('Слишком большая сумма. Проверьте количество и цену.');
    const snap = prev ? { product_id: p.id, category: prev.category, product_name: prev.product_name, spec_label: prev.spec_label } : snapshot(p);
    return { ...snap, qty, currency, price, net: currency === 'UZS' ? roundUzs(qty * price) : qty * price };
  });
  const { total, cents } = toUzsLines(lines, rateE2);
  let supplier = null;
  if (body.supplierId) {
    supplier = db.get('SELECT * FROM suppliers WHERE id=?', v.id(body.supplierId, 'Поставщик'));
    if (!supplier || (supplier.deleted_at && old?.supplier_id !== supplier.id)) throw notFound('Поставщик не найден');
  }
  const fields = {
    occurred_at: old && !body.occurredAt ? old.occurred_at : v.dateTime(body.occurredAt), rate_e2: rateE2, location, currency, total_uzs: total,
    total_usd: currency === 'USD' ? cents : null, method: account, supplier_id: supplier?.id ?? null, supplier_name: supplier?.name ?? null,
    comment: v.text(body.comment, 'Комментарий', { max: 500 }),
  };
  guardMoney(db, () => {
    if (old) {
      db.run('DELETE FROM money_entries WHERE op_id=?', id);
      db.run('DELETE FROM op_lines WHERE op_id=?', id);
      db.update('operations', id, { ...fields, updated_at: v.localIso() });
    } else id = createOp(db, 'purchase', body, fields);
    for (const l of lines) db.insert('op_lines', { op_id: id, ...l });
    if (account === 'cash_usd') money(db, id, account, -(currency === 'USD' ? cents : uzsToUsd(total, rateE2)), -total);
    else if (account !== 'none') money(db, id, account, -total, -total);
    rebuildProducts(db, [...oldLines, ...lines].map((l) => l.product_id));
  });
  return getOperation(db, id);
}

// ---------- перемещение ----------
export function createTransfer(db, body) {
  const from = v.oneOf(body.from, LOC, 'Откуда');
  const to = v.oneOf(body.to, LOC, 'Куда');
  if (from === to) throw new UserError('Выберите разные места: откуда и куда.');
  const lines = v.list(body.lines, 'Товары').map((x) => ({ ...snapshot(liveProduct(db, x.productId)), qty: qtyOf(x.qty) }));
  const id = createOp(db, 'transfer', body, { occurred_at: v.dateTime(body.occurredAt), rate_e2: rateFor(db, {}), location: from, to_location: to, comment: v.text(body.comment, 'Комментарий', { max: 500 }) });
  for (const l of lines) db.insert('op_lines', { op_id: id, ...l });
  rebuildProducts(db, lines.map((l) => l.product_id));
  return getOperation(db, id);
}

// ---------- деньги: расход, внесение, обмен, оплата долга ----------
function amountPart(db, body, account) {
  const { currency } = ACCOUNTS[account];
  const rateE2 = rateFor(db, body);
  const raw = v.amount(body.amount, currency, 'Сумма');
  const amount = currency === 'UZS' ? roundUzs(raw) : raw;
  if (!amount) throw new UserError('Сумма слишком маленькая: сумы округляются до 1 000.', { field: 'Сумма' });
  return { currency, rateE2, amount, uzs: currency === 'USD' ? usdToUzs(amount, rateE2) : amount };
}
function simpleMoneyOp(db, type, sign, body, titleName) {
  const account = v.oneOf(body.account, ACC, 'Способ оплаты');
  const a = amountPart(db, body, account);
  let id;
  guardMoney(db, () => {
    id = createOp(db, type, body, {
      occurred_at: v.dateTime(body.occurredAt), rate_e2: a.rateE2, total_uzs: a.uzs, total_usd: a.currency === 'USD' ? a.amount : null, currency: a.currency,
      method: account, title: v.text(body.title, titleName, { max: 100 }), comment: v.text(body.comment, 'Комментарий', { max: 500 }),
    });
    money(db, id, account, sign * a.amount, sign * a.uzs);
  });
  return getOperation(db, id);
}
export const createExpense = (db, body) => simpleMoneyOp(db, 'expense', -1, body, 'На что потрачено');
export const createIncome = (db, body) => simpleMoneyOp(db, 'income', 1, body, 'Откуда деньги');

export function createExchange(db, body) {
  const from = v.currency(body.from);
  const rateE2 = rateFor(db, body);
  const amount = from === 'UZS' ? roundUzs(v.amount(body.amount, from, 'Сколько отдаём')) : v.amount(body.amount, from, 'Сколько отдаём');
  const got = from === 'USD' ? usdToUzs(amount, rateE2) : uzsToUsd(amount, rateE2);
  if (!amount || !got) throw new UserError('Сумма слишком маленькая для обмена.', { field: 'Сколько отдаём' });
  const uzs = from === 'USD' ? got : amount;
  const usd = from === 'USD' ? amount : got;
  let id;
  guardMoney(db, () => {
    id = createOp(db, 'exchange', body, { occurred_at: v.dateTime(body.occurredAt), rate_e2: rateE2, total_uzs: uzs, total_usd: usd, currency: from, comment: v.text(body.comment, 'Комментарий', { max: 500 }) });
    const s = from === 'USD' ? 1 : -1;
    money(db, id, 'cash_uzs', s * uzs, s * uzs);
    money(db, id, 'cash_usd', -s * usd, -s * uzs);
  });
  return getOperation(db, id);
}

export function createPayment(db, body) {
  const c = getCustomer(db, v.id(body.customerId, 'Покупатель'));
  const account = v.oneOf(body.account, ACC, 'Способ оплаты');
  const a = amountPart(db, body, account);
  const debtCur = v.currency(body.debtCurrency ?? 'UZS');
  const owed = debtCur === 'USD' ? c.debtUsd : c.debt;
  if (owed <= 0) fail(`У покупателя «${c.name}» нет долга ${debtCur === 'USD' ? 'в долларах' : 'в сумах'}.`, 'debt');
  // На сколько уменьшится долг, в валюте долга. Другая валюта пересчитывается по курсу на день оплаты.
  let paid = debtCur === 'UZS' ? a.uzs : a.currency === 'USD' ? a.amount : uzsToUsd(a.amount, a.rateE2);
  // Весь долг в долларах, оплаченный сумами: закрываем полностью, без остатка в несколько центов.
  if (debtCur === 'USD' && a.currency === 'UZS' && a.amount === Math.max(UZS_STEP, usdToUzs(owed, a.rateE2))) paid = owed;
  if (!paid) throw new UserError('Сумма слишком маленькая.', { field: 'Сумма' });
  if (paid > owed) fail(`Сумма больше долга. Долг покупателя: ${fmtMoney(owed, debtCur)}.`, 'debt');
  const id = createOp(db, 'payment', body, {
    occurred_at: v.dateTime(body.occurredAt), rate_e2: a.rateE2, total_uzs: a.uzs, total_usd: a.currency === 'USD' ? a.amount : null, currency: a.currency, method: account,
    customer_id: c.id, customer_name: c.name, customer_phone: c.phone, comment: v.text(body.comment, 'Комментарий', { max: 500 }),
  });
  money(db, id, account, a.amount, a.uzs);
  addDebt(db, id, c.id, debtCur, -paid, -a.uzs);
  return getOperation(db, id);
}

// ---------- удаление ----------
export function deleteOperation(db, id) {
  const op = getOp(db, id);
  const products = productIdsOf(db, id);
  const { warnings } = guardMoney(db, () => {
    const deleted_at = v.localIso();
    if (op.type === 'sale') {
      for (const r of db.all("SELECT id FROM operations WHERE source_op_id=? AND type='return' AND deleted_at IS NULL", id)) db.update('operations', r.id, { deleted_at });
    }
    db.update('operations', id, { deleted_at });
    rebuildProducts(db, products);
    guardDebt(db, [op.customer_id]);
  }, { soft: op.type === 'sale' });
  return { ok: true, number: op.number, warnings };
}

// ---------- просмотр ----------
export function getOperation(db, id) {
  const o = getOp(db, id);
  const src = o.source_op_id ? db.get('SELECT id, number FROM operations WHERE id=?', o.source_op_id) : null;
  const lines = (o.type === 'sale' ? saleReturnState(db, id) : db.all('SELECT * FROM op_lines WHERE op_id=? ORDER BY id', id)).map((l) => ({
    id: l.id, productId: l.product_id, name: l.product_name, category: l.category, qty: l.qty, currency: l.currency, price: l.price,
    discountType: l.discount_type, discountValue: l.discount_value, discount: l.discount, net: l.net, netUzs: l.net_uzs, costT: l.cost_t,
    returnedQty: l.back_qty ?? 0, returnedUzs: l.back_uzs ?? 0,
  }));
  return {
    id: o.id, type: o.type, number: o.number, occurredAt: o.occurred_at, createdAt: o.created_at, updatedAt: o.updated_at, rateE2: o.rate_e2, totalUzs: o.total_uzs, totalUsd: o.total_usd,
    currency: o.currency, location: o.location, toLocation: o.to_location, customerId: o.customer_id, customerName: o.customer_name, customerPhone: o.customer_phone,
    supplierId: o.supplier_id, supplierName: o.supplier_name, method: o.method, title: o.title, comment: o.comment, source: src, lines,
    payments: [
      ...db.all('SELECT account method, amount, amount_uzs amountUzs FROM money_entries WHERE op_id=? ORDER BY id', id),
      ...db.all("SELECT CASE currency WHEN 'USD' THEN 'debt_usd' ELSE 'debt' END method, amount, amount_uzs amountUzs FROM debt_entries WHERE op_id=? ORDER BY id", id),
    ],
    returns: o.type === 'sale' ? db.all("SELECT id, number, occurred_at occurredAt, total_uzs totalUzs, method FROM operations WHERE source_op_id=? AND deleted_at IS NULL ORDER BY occurred_at, id", id) : [],
  };
}

export function listOperations(db, q) {
  const w = ['o.deleted_at IS NULL'], a = [];
  const add = (sql, ...args) => { w.push(sql); a.push(...args); };
  if (q.type) add('o.type=?', v.oneOf(q.type, Object.keys(PREFIX), 'Вид операции'));
  if (q.from) add('o.occurred_at>=?', `${v.day(q.from, 'С')}T00:00:00`);
  if (q.to) add('o.occurred_at<=?', `${v.day(q.to, 'По')}T23:59:59`);
  for (const [k, col] of [['customerId', 'customer_id'], ['supplierId', 'supplier_id']]) if (q[k]) add(`o.${col}=?`, v.id(Number(q[k]), 'Код'));
  if (q.method) {
    v.oneOf(q.method, [...ACC, 'debt'], 'Способ оплаты');
    if (q.method === 'debt') add('EXISTS (SELECT 1 FROM debt_entries d WHERE d.op_id=o.id)');
    else add('EXISTS (SELECT 1 FROM money_entries m WHERE m.op_id=o.id AND m.account=?)', q.method);
  }
  if (q.q) {
    const like = `%${lower(String(q.q).trim().slice(0, 100)).replace(/[\\%_]/g, '\\$&')}%`;
    add(`(ru(o.number) LIKE ? ESCAPE '\\' OR ru(o.customer_name) LIKE ? ESCAPE '\\' OR ru(o.customer_phone) LIKE ? ESCAPE '\\' OR ru(o.supplier_name) LIKE ? ESCAPE '\\' OR ru(o.title) LIKE ? ESCAPE '\\' OR ru(o.comment) LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM op_lines l WHERE l.op_id=o.id AND ru(l.product_name) LIKE ? ESCAPE '\\'))`, ...Array(7).fill(like));
  }
  const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
  const offset = Math.max(Number(q.offset) || 0, 0);
  const where = w.join(' AND ');
  const { n } = db.get(`SELECT count(*) n FROM operations o WHERE ${where}`, ...a);
  const rows = db.all(
    `SELECT o.id, o.type, o.number, o.occurred_at occurredAt, o.total_uzs totalUzs, o.total_usd totalUsd, o.currency, o.location, o.to_location toLocation, o.method, o.title, o.comment,
       o.customer_name customerName, o.supplier_name supplierName, (SELECT number FROM operations s WHERE s.id=o.source_op_id) sourceNumber,
       (SELECT group_concat(product_name || ' — ' || qty || ' шт.', '; ') FROM op_lines l WHERE l.op_id=o.id) items,
       (SELECT group_concat(account) FROM money_entries m WHERE m.op_id=o.id) accounts,
       EXISTS (SELECT 1 FROM debt_entries d WHERE d.op_id=o.id) hasDebt,
       (SELECT COALESCE(SUM(r.total_uzs),0) FROM operations r WHERE r.source_op_id=o.id AND r.deleted_at IS NULL) returnedUzs
     FROM operations o WHERE ${where} ORDER BY o.occurred_at DESC, o.id DESC LIMIT ? OFFSET ?`, ...a, limit, offset);
  return { total: n, rows };
}
