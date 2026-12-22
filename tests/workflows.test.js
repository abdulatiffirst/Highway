import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { localIso } from '../server/validate.js';

const uzs = (amount) => [{ method: 'cash_uzs', amount }];
const ago = (min) => localIso(new Date(Date.now() - min * 60_000));

test('закупки: средневзвешенная себестоимость, прибыль и касса', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.post('/api/incomes', { account: 'cash_uzs', amount: 20_000_000 });
  await h.buy(p.id, 10, 500_000, { account: 'cash_uzs' });
  await h.buy(p.id, 10, 700_000, { account: 'cash_uzs', location: 'warehouse' });
  assert.equal((await h.money()).cash_uzs, 8_000_000);
  assert.equal((await h.product(p.id)).valueT, 12_000_000_00);
  const s = await h.sell(p.id, 3, 1_000_000);
  assert.equal(s.number, 'SALE-0001');
  const r = await h.year();
  assert.deepEqual([r.salesUzs, r.cogsUzs, r.grossUzs, r.netUzs], [3_000_000, 1_800_000, 1_200_000, 1_200_000]);
  assert.equal(r.expensesUzs, 0, 'закупка — не расход');
  const st = await h.get('/api/reports/stock');
  assert.equal(st.totalValueUzs, 10_200_000);
  const a = await h.get('/api/reports/stock?location=store'), b = await h.get('/api/reports/stock?location=warehouse');
  assert.deepEqual([a.totalQty, b.totalQty, a.totalValueUzs + b.totalValueUzs], [7, 10, 10_200_000]);
  await h.consistent();
});

test('себестоимость не накапливает ошибку: неделящиеся цены', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 3, 333_333);
  await h.buy(p.id, 4, 77_77, { currency: 'USD' });
  for (let i = 0; i < 7; i++) { await h.sell(p.id, 1, 1_000_000); await h.consistent(); }
  assert.equal((await h.product(p.id)).valueT, 0);
});

test('доллары: закупка, продажа, центы и исторический курс', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.post('/api/incomes', { account: 'cash_usd', amount: 1000_00 });
  const b = await h.buy(p.id, 10, 45_55, { currency: 'USD', account: 'cash_usd' });
  assert.equal(b.totalUsd, 455_50);
  assert.equal((await h.money()).cash_usd, 544_50);
  const lines = [{ productId: p.id, qty: 2, currency: 'USD', price: 60_25 }];
  const q = await h.post('/api/sales/quote', { location: 'store', lines });
  assert.deepEqual([q.totalUsd, q.totalUzs], [120_50, 1_524_000]);
  await h.post('/api/sales', { location: 'store', lines, payments: [{ method: 'cash_usd', amount: 120_50 }] });
  assert.equal((await h.money()).cash_usd, 665_00);
  const before = await h.year();
  await h.put('/api/rate', { rateE2: 15_000_00 });
  const after = await h.year();
  for (const k of ['salesUzs', 'cogsUzs', 'grossUzs', 'netUzs']) assert.equal(after[k], before[k], k);
  assert.equal(after.money.usdInUzs, 665 * 15_000);
  const s = (await h.get('/api/operations?type=sale')).rows[0];
  assert.equal((await h.get(`/api/operations/${s.id}`)).rateE2, 12_650_00);
  const now = await h.product(p.id);
  assert.deepEqual([now.sellUzs, now.sellUsd], [1_000_000, 80_00], 'цены товара не зависят от курса');
  // правка старой продажи сохраняет её курс
  const full = await h.get(`/api/operations/${s.id}`);
  const e = await h.put(`/api/sales/${s.id}`, { location: 'store', lines: [{ ...lines[0], id: full.lines[0].id }], payments: [{ method: 'cash_usd', amount: 120_50 }] });
  assert.equal(e.rateE2, 12_650_00);
  await h.consistent();
});

test('смешанная оплата и долг, проверка сумм', async (t) => {
  const h = await start(t);
  const a = await h.makeProduct(), b = await h.makeProduct({ category: 'battery', attrs: { capacity: 60, tech: 'AGM' } });
  await h.buy(a.id, 10, 500_000); await h.buy(b.id, 5, 400_000);
  const lines = [{ productId: a.id, qty: 4, currency: 'UZS', price: 900_000 }, { productId: b.id, qty: 1, currency: 'USD', price: 65_33 }];
  const { totalUzs } = await h.post('/api/sales/quote', { location: 'store', lines });
  assert.equal(totalUzs, 3_600_000 + 826_000);
  const pay = [{ method: 'cash_uzs', amount: 1_000_000 }, { method: 'cash_usd', amount: 100_00 }, { method: 'card', amount: 500_000 }, { method: 'transfer', amount: 161_000 }, { method: 'debt', amount: 1_500_000 }];
  await h.fails('POST', '/api/sales', { location: 'store', lines, payments: pay }, /укажите покупателя/);
  await h.fails('POST', '/api/sales', { location: 'store', lines, payments: pay.slice(0, 4) }, /не хватает 1.500.000/);
  await h.fails('POST', '/api/sales', { location: 'store', lines, payments: [...pay.slice(0, 4), { method: 'debt', amount: 1_600_000 }] }, /лишние 100.000/);
  await h.fails('POST', '/api/sales', { location: 'store', lines, payments: [{ method: 'cash_uzs', amount: -5 }] });
  const s = await h.post('/api/sales', { location: 'store', lines, payments: pay, customer: { name: 'Али', phone: '+998 90 123-45-67' } });
  assert.deepEqual(await h.money(), { cash_uzs: 1_000_000, cash_usd: 100_00, card: 500_000, transfer: 161_000 });
  assert.equal(await h.debt(s.customerId), 1_500_000);
  assert.equal((await h.year()).salesUzs, 4_426_000);
  // тот же покупатель не дублируется
  const s2 = await h.sell(a.id, 1, 900_000, { payments: [{ method: 'debt', amount: 900_000 }], customer: { name: 'али', phone: '998901234567' } });
  assert.equal(s2.customerId, s.customerId);
  await h.consistent();
});

test('скидки: сумма и процент, ручная цена', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 10, 500_000);
  const s = await h.post('/api/sales', { location: 'store', payments: uzs(3_655_000), lines: [
    { productId: p.id, qty: 2, currency: 'UZS', price: 1_000_000, discountType: 'amount', discountValue: 100_000 },
    { productId: p.id, qty: 2, currency: 'UZS', price: 950_000, discountType: 'percent', discountValue: 7_63 }] });
  assert.deepEqual(s.lines.map((l) => l.net), [1_900_000, 1_755_000]); // 1 900 000 − 7,63 % = 1 755 030
  assert.equal(s.lines[1].price, 950_000);
  assert.equal((await h.year()).grossUzs, 1_655_000);
  await h.fails('POST', '/api/sales', { location: 'store', payments: [], lines: [{ productId: p.id, qty: 1, currency: 'UZS', price: 1000, discountType: 'amount', discountValue: 2000 }] }, /Скидка больше/);
  await h.fails('POST', '/api/sales', { location: 'store', payments: [], lines: [{ productId: p.id, qty: 1, currency: 'UZS', price: 1000, discountType: 'percent', discountValue: 10001 }] });
  await h.consistent();
});

test('склад: нехватка проверяется отдельно, перемещение', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct({ fields: { minStock: 3 } });
  await h.buy(p.id, 5, 500_000, { location: 'warehouse' });
  await h.fails('POST', '/api/sales', { location: 'store', lines: [{ productId: p.id, qty: 1, currency: 'UZS', price: 1_000_000 }], payments: uzs(1_000_000) }, /в магазине есть 0 шт/);
  assert.equal((await h.get('/api/operations?type=sale')).total, 0, 'неудачная продажа полностью отменена');
  assert.equal((await h.money()).cash_uzs, 0);
  const tr = await h.post('/api/transfers', { from: 'warehouse', to: 'store', lines: [{ productId: p.id, qty: 2 }] });
  assert.equal(tr.number, 'TRANSFER-0001');
  let x = await h.product(p.id);
  assert.deepEqual([x.qtyStore, x.qtyWarehouse, x.valueT, x.low], [2, 3, 2_500_000_00, false]);
  await h.fails('POST', '/api/transfers', { from: 'warehouse', to: 'store', lines: [{ productId: p.id, qty: 4 }] }, /есть 3 шт/);
  await h.fails('POST', '/api/transfers', { from: 'store', to: 'store', lines: [{ productId: p.id, qty: 1 }] });
  // две строки одного товара вместе превышают остаток
  await h.fails('POST', '/api/sales', { location: 'store', payments: uzs(4_000_000), lines: [1, 2].map(() => ({ productId: p.id, qty: 2, currency: 'UZS', price: 1_000_000 })) }, /Недостаточно/);
  await h.sell(p.id, 2, 1_000_000);
  x = await h.product(p.id);
  assert.equal(x.low, true);
  await h.fails('DELETE', `/api/operations/${tr.id}`, null, /Недостаточно/);
  assert.equal((await h.get(`/api/movements?productId=${p.id}`)).total, 4);
  await h.consistent();
});

test('правка и удаление продажи', async (t) => {
  const h = await start(t);
  const a = await h.makeProduct(), b = await h.makeProduct();
  await h.buy(a.id, 10, 500_000); await h.buy(b.id, 10, 300_000);
  const c = await h.post('/api/customers', { name: 'Карим', phone: '901112233' });
  const s = await h.sell(a.id, 4, 1_000_000, { customerId: c.id, payments: [{ method: 'card', amount: 1_000_000 }, { method: 'debt', amount: 3_000_000 }] });
  const n = h.store.list().length;
  const e = await h.put(`/api/sales/${s.id}`, { location: 'store', payments: [{ method: 'transfer', amount: 2_000_000 }, { method: 'debt', amount: 500_000 }], customerId: c.id,
    lines: [{ id: s.lines[0].id, productId: a.id, qty: 1, currency: 'UZS', price: 1_100_000 }, { productId: b.id, qty: 2, currency: 'UZS', price: 700_000 }] });
  assert.equal(e.number, s.number);
  assert.equal(e.occurredAt, s.occurredAt);
  assert.equal(h.store.list().length, n + 1, 'копия перед правкой');
  assert.deepEqual(await h.money(), { cash_uzs: 0, cash_usd: 0, card: 0, transfer: 2_000_000 });
  assert.equal(await h.debt(c.id), 500_000);
  assert.deepEqual([(await h.product(a.id)).qty, (await h.product(b.id)).qty], [9, 8]);
  let r = await h.year();
  assert.deepEqual([r.salesUzs, r.cogsUzs, r.grossUzs], [2_500_000, 1_100_000, 1_400_000]);
  await h.consistent();
  await h.fails('PUT', `/api/sales/${s.id}`, { location: 'store', payments: uzs(99_000_000), lines: [{ productId: a.id, qty: 99, currency: 'UZS', price: 1_000_000 }] }, /Недостаточно/);
  assert.equal((await h.get(`/api/operations/${s.id}`)).totalUzs, 2_500_000, 'неудачная правка ничего не меняет');
  await h.del(`/api/operations/${s.id}`);
  assert.deepEqual(await h.money(), { cash_uzs: 0, cash_usd: 0, card: 0, transfer: 0 });
  assert.equal(await h.debt(c.id), 0);
  r = await h.year();
  assert.deepEqual([r.salesUzs, r.cogsUzs, r.netUzs], [0, 0, 0]);
  assert.equal((await h.sell(a.id, 1, 1_000_000)).number, 'SALE-0002', 'номер не используется повторно');
  await h.consistent();
});

test('удаление продажи пересчитывает себестоимость последующих', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 10, 100_000, { occurredAt: ago(50) });
  const s1 = await h.sell(p.id, 5, 200_000, { occurredAt: ago(40) });
  await h.buy(p.id, 5, 200_000, { occurredAt: ago(30) });
  const s2 = await h.sell(p.id, 1, 300_000, { occurredAt: ago(20) });
  assert.equal(s2.lines[0].costT, 150_000_00);
  await h.del(`/api/operations/${s1.id}`);
  assert.equal((await h.get(`/api/operations/${s2.id}`)).lines[0].costT, 133_333_33);
  await h.consistent();
});

test('возвраты: частичные, несколько, разные способы', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 10, 500_000);
  const s = await h.sell(p.id, 3, 1_000_000, { lines: [{ productId: p.id, qty: 3, price: 1_000_000, currency: 'UZS', discountType: 'amount', discountValue: 100_000 }], payments: uzs(2_900_000) });
  const L = s.lines[0].id;
  const ret = (qty, method = 'cash_uzs') => ({ saleId: s.id, method, lines: [{ lineId: L, qty }] });
  await h.fails('POST', '/api/returns', ret(4), /не больше 3/);
  await h.fails('POST', '/api/returns', ret(1, 'card'), /Не хватает денег/);
  const r1 = await h.post('/api/returns', ret(1));
  assert.equal(r1.number, 'RETURN-0001');
  assert.equal(r1.totalUzs, 967_000);
  await h.fails('POST', '/api/returns', ret(3), /не больше 2/);
  let y = await h.year();
  assert.deepEqual([y.salesUzs, y.returnsUzs, y.revenueUzs, y.cogsUzs, y.grossUzs], [2_900_000, 967_000, 1_933_000, 1_000_000, 933_000]);
  // продажу с возвратом нельзя урезать ниже возвращённого, но можно менять в остальном
  await h.fails('PUT', `/api/sales/${s.id}`, { location: 'store', lines: [{ productId: p.id, qty: 1, currency: 'UZS', price: 1 }], payments: [] }, /возврат/);
  await h.post('/api/returns', ret(2));
  y = await h.year();
  assert.deepEqual([y.revenueUzs, y.cogsUzs, y.grossUzs], [0, 0, 0]);
  assert.equal((await h.money()).cash_uzs, 0);
  assert.deepEqual([(await h.product(p.id)).qty, (await h.product(p.id)).valueT], [10, 5_000_000_00]);
  await h.fails('POST', '/api/returns', ret(1), /не больше 0/);
  assert.equal((await h.get(`/api/operations/${s.id}`)).returns.length, 2);
  await h.consistent();
  await h.del(`/api/operations/${r1.id}`);
  assert.equal((await h.product(p.id)).qty, 9);
  assert.equal((await h.money()).cash_uzs, 967_000);
  await h.del(`/api/operations/${s.id}`); // вместе с оставшимся возвратом
  assert.equal((await h.get('/api/operations?type=return')).total, 0);
  assert.equal((await h.money()).cash_uzs, 0);
  await h.consistent();
});

test('возврат долларами по курсу продажи и возврат в счёт долга', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 10, 30_00, { currency: 'USD' });
  const s = await h.post('/api/sales', { location: 'store', lines: [{ productId: p.id, qty: 2, currency: 'USD', price: 45_50 }], payments: [{ method: 'cash_usd', amount: 91_00 }] });
  await h.put('/api/rate', { rateE2: 13_000_00 });
  await h.post('/api/returns', { saleId: s.id, method: 'cash_usd', lines: [{ lineId: s.lines[0].id, qty: 1 }] });
  assert.equal((await h.money()).cash_usd, 45_50);
  await h.post('/api/returns', { saleId: s.id, method: 'cash_usd', lines: [{ lineId: s.lines[0].id, qty: 1 }] });
  assert.equal((await h.money()).cash_usd, 0);
  assert.equal((await h.year()).netUzs, 0);
  const d = await h.sell(p.id, 2, 1_000_000, { payments: [{ method: 'debt', amount: 2_000_000 }], customer: { name: 'Вали' } });
  const x = await h.post('/api/sales', { location: 'store', lines: [{ productId: p.id, qty: 1, currency: 'UZS', price: 1000 }], payments: uzs(1000) });
  await h.fails('POST', '/api/returns', { saleId: x.id, method: 'debt', lines: [{ lineId: x.lines[0].id, qty: 1 }] }, /не указан покупатель/);
  await h.post('/api/returns', { saleId: d.id, method: 'debt', lines: [{ lineId: d.lines[0].id, qty: 1 }] });
  assert.equal(await h.debt(d.customerId), 1_000_000);
  // смена покупателя в продаже переносит и возврат в счёт долга
  const other = await h.post('/api/customers', { name: 'Гани' });
  await h.put(`/api/sales/${d.id}`, { location: 'store', customerId: other.id, lines: [{ id: d.lines[0].id, productId: p.id, qty: 2, currency: 'UZS', price: 1_000_000 }], payments: [{ method: 'debt', amount: 2_000_000 }] });
  assert.deepEqual([await h.debt(d.customerId), await h.debt(other.id)], [0, 1_000_000]);
  await h.consistent();
});

test('долги: частичные оплаты разными способами', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 5, 500_000);
  const s = await h.sell(p.id, 3, 1_000_000, { payments: [{ method: 'debt', amount: 3_000_000 }], customer: { name: 'Олим', phone: '1' } });
  const c = s.customerId;
  const pay = (account, amount) => h.post('/api/payments', { customerId: c, account, amount });
  assert.equal((await pay('cash_uzs', 500_000)).number, 'PAYMENT-0001');
  await pay('cash_usd', 100_00); await pay('card', 100_000);
  const last = await pay('transfer', 35_000);
  assert.equal(await h.debt(c), 3_000_000 - 500_000 - 1_265_000 - 135_000);
  assert.deepEqual(await h.money(), { cash_uzs: 500_000, cash_usd: 100_00, card: 100_000, transfer: 35_000 });
  const y = await h.year();
  assert.equal(y.salesUzs, 3_000_000, 'оплата долга — не выручка');
  assert.equal(y.money.debtsUzs, 1_100_000);
  await h.fails('POST', '/api/payments', { customerId: c, account: 'cash_uzs', amount: 1_200_000 }, /больше долга/);
  await h.fails('DELETE', `/api/customers/${c}`, null, /числится долг/);
  await h.fails('DELETE', `/api/operations/${s.id}`, null, /переплата/);
  await h.del(`/api/operations/${last.id}`);
  assert.equal(await h.debt(c), 1_135_000);
  await pay('cash_uzs', 1_135_000);
  assert.equal(await h.debt(c), 0);
  await h.del(`/api/customers/${c}`);
  assert.equal((await h.get(`/api/operations/${s.id}`)).customerName, 'Олим', 'история сохраняет покупателя');
  await h.consistent();
});

test('расходы и обмен валюты', async (t) => {
  const h = await start(t);
  await h.fails('POST', '/api/expenses', { account: 'cash_uzs', amount: 10_000 }, /Не хватает денег/);
  await h.post('/api/incomes', { account: 'cash_uzs', amount: 5_000_000 });
  await h.post('/api/incomes', { account: 'cash_usd', amount: 500_00 });
  const e = await h.post('/api/expenses', { account: 'cash_uzs', amount: 200_400, title: 'Аренда' });
  assert.deepEqual([e.number, e.totalUzs], ['EXPENSE-0001', 200_000]);
  await h.post('/api/expenses', { account: 'cash_usd', amount: 10_55 });
  const x = await h.post('/api/exchanges', { from: 'USD', amount: 100_00, rateE2: 12_700_00 });
  assert.equal(x.number, 'EXCHANGE-0001');
  await h.post('/api/exchanges', { from: 'UZS', amount: 1_280_000, rateE2: 12_800_00 });
  assert.deepEqual(await h.money(), { cash_uzs: 5_000_000 - 200_000 + 1_270_000 - 1_280_000, cash_usd: 500_00 - 10_55, card: 0, transfer: 0 });
  const y = await h.year();
  assert.deepEqual([y.salesUzs, y.expensesUzs, y.netUzs], [0, 333_000, -333_000]);
  assert.deepEqual(y.expensesByCurrency, { UZS: 200_000, USD: 10_55 });
  await h.fails('POST', '/api/exchanges', { from: 'USD', amount: 10_000_00 }, /Не хватает/);
  assert.equal((await h.get('/api/settings')).rateE2, 12_650_00, 'курс обмена не меняет основной курс');
  await h.consistent();
});

test('закупка: правка и удаление, запрет при проданном товаре', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  const b = await h.buy(p.id, 5, 500_000, { occurredAt: ago(10) });
  const s = await h.sell(p.id, 2, 1_000_000);
  await h.fails('DELETE', `/api/operations/${b.id}`, null, /Недостаточно/);
  await h.put(`/api/purchases/${b.id}`, { location: 'store', currency: 'UZS', account: 'cash_uzs', lines: [{ productId: p.id, qty: 5, price: 400_000 }] });
  assert.equal((await h.get(`/api/operations/${s.id}`)).lines[0].costT, 800_000_00);
  assert.equal((await h.money()).cash_uzs, 0);
  await h.fails('PUT', `/api/purchases/${b.id}`, { location: 'store', currency: 'UZS', account: 'none', lines: [{ productId: p.id, qty: 1, price: 400_000 }] }, /Недостаточно/);
  // продажу удалить можно, даже если деньги уже потрачены, но с предупреждением
  const d = await h.del(`/api/operations/${s.id}`);
  assert.match(d.warnings[0], /отрицательным/);
  await h.del(`/api/operations/${b.id}`);
  assert.equal((await h.money()).cash_uzs, 0);
  await h.consistent();
});

test('каталог: правки и удаление не меняют историю', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct({ brand: 'Michelin', attrs: { size: '205/55r16' } });
  assert.equal(p.name, 'Шина Michelin 205/55 R16');
  await h.fails('POST', '/api/brands', { category: 'tire', name: 'MICHELIN' }, /уже есть/);
  await h.fails('POST', '/api/specs', { category: 'tire', attrs: { size: '205/55 Р16' } }, /уже есть/);
  await h.fails('POST', '/api/products', { category: 'tire', brandId: p.brandId, specId: p.specId, sellUzs: 1000 }, /уже есть/);
  await h.buy(p.id, 1, 500_000);
  await h.fails('DELETE', `/api/products/${p.id}`, null, /есть в наличии/);
  const s = await h.sell(p.id, 1, 1_000_000);
  await h.put(`/api/brands/${p.brandId}`, { name: 'Другой' });
  await h.del(`/api/specs/${p.specId}`);
  await h.del(`/api/brands/${p.brandId}`);
  await h.del(`/api/products/${p.id}`);
  assert.equal((await h.get('/api/products')).length, 0);
  assert.equal((await h.get(`/api/operations/${s.id}`)).lines[0].name, 'Шина Michelin 205/55 R16');
  // правка старой продажи удалённого товара работает и не меняет название
  const e = await h.put(`/api/sales/${s.id}`, { location: 'store', lines: [{ id: s.lines[0].id, productId: p.id, qty: 1, currency: 'UZS', price: 900_000 }], payments: uzs(900_000) });
  assert.equal(e.lines[0].name, 'Шина Michelin 205/55 R16');
  await h.post('/api/returns', { saleId: s.id, method: 'cash_uzs', lines: [{ lineId: s.lines[0].id, qty: 1 }] });
  assert.equal((await h.get('/api/products')).length, 1, 'товар с остатком снова виден');
  await h.consistent();
});

test('масла и аккумуляторы: характеристики', async (t) => {
  const h = await start(t);
  const o = await h.makeProduct({ category: 'oil', brand: 'Shell', attrs: { oilType: 'motor', viscosity: '5w-30', standard: 'API SN', volume: '4' }, fields: { model: 'Helix' } });
  assert.equal(o.name, 'Масло Shell Helix Моторное, 5W-30, API SN, 4 л');
  await h.fails('POST', '/api/specs', { category: 'oil', attrs: { oilType: 'motor', viscosity: '5W-30', volume: 'много' } }, /Объём/);
  await h.fails('POST', '/api/specs', { category: 'battery', attrs: {} }, /Ёмкость/);
});

test('повторная отправка не создаёт дубль; даты проверяются', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 5, 500_000);
  const body = { requestId: 'abc', location: 'store', lines: [{ productId: p.id, qty: 1, currency: 'UZS', price: 1_000_000 }], payments: uzs(1_000_000) };
  const a = await h.post('/api/sales', body), b = await h.post('/api/sales', body);
  assert.equal(a.id, b.id);
  assert.equal((await h.product(p.id)).qty, 4);
  await h.fails('POST', '/api/sales', { ...body, requestId: 'x', occurredAt: '2099-01-01T10:00' }, /будущем/);
  await h.fails('POST', '/api/sales', { ...body, requestId: 'y', occurredAt: '2020-01-01T10:00' }, /На 01\.01\.2020/);
  await h.fails('POST', '/api/sales', { ...body, requestId: 'z', occurredAt: '2026-02-31T10:00' }, /неверно/);
});

test('история: фильтры и поиск по-русски', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct({ brand: 'Кама' });
  await h.buy(p.id, 5, 500_000, { occurredAt: '2025-03-10T09:00' });
  await h.sell(p.id, 1, 1_000_000, { customer: { name: 'Семён' }, occurredAt: '2025-03-11T09:00' });
  await h.sell(p.id, 1, 1_000_000, { occurredAt: '2025-04-01T00:00' });
  assert.equal((await h.get('/api/operations')).total, 3);
  assert.equal((await h.get('/api/operations?q=' + encodeURIComponent('кАМа'))).total, 3);
  assert.equal((await h.get('/api/operations?q=' + encodeURIComponent('семен'))).total, 1);
  assert.equal((await h.get('/api/operations?q=%25')).total, 0);
  assert.equal((await h.get('/api/operations?type=sale&from=2025-03-01&to=2025-03-31')).total, 1);
  assert.equal((await h.get('/api/operations?method=cash_uzs')).total, 2);
  const m = await h.get('/api/reports/finance?period=month&date=2025-03-15');
  assert.deepEqual([m.from, m.to, m.salesUzs, m.money.balances.cash_uzs], ['2025-03-01', '2025-03-31', 1_000_000, 1_000_000]);
  const w = await h.get('/api/reports/finance?period=week&date=2025-03-16');
  assert.deepEqual([w.from, w.to], ['2025-03-10', '2025-03-16']);
  const y = await h.get('/api/reports/finance?period=year&date=2025-06-01');
  assert.deepEqual(y.breakdown.map((x) => [x.key, x.salesUzs]), [['2025-03', 1_000_000], ['2025-04', 1_000_000]]);
  assert.equal((await h.get('/api/reports/sold?period=year&date=2025-06-01')).total.sold, 2);
});

test('случайные операции: учёт всегда сходится', async (t) => {
  const h = await start(t);
  let seed = 20261222; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const ps = [await h.makeProduct(), await h.makeProduct(), await h.makeProduct()];
  const c = await h.post('/api/customers', { name: 'Тест' });
  await h.post('/api/incomes', { account: 'cash_uzs', amount: 900_000_000 });
  await h.post('/api/incomes', { account: 'cash_usd', amount: 90_000_00 });
  const loc = () => (rnd(2) ? 'store' : 'warehouse');
  let good = 0;
  for (let i = 0; i < 400; i++) {
    const p = ps[rnd(3)], usd = rnd(2);
    let r;
    const saleBody = async (old) => {
      const lines = Array.from({ length: 1 + rnd(3) }, () => { const u = rnd(2); return { productId: ps[rnd(3)].id, qty: 1 + rnd(4), currency: u ? 'USD' : 'UZS', price: u ? 5000 + rnd(5000) : 600_000 + rnd(600_000), discountType: ['amount', 'percent', null][rnd(3)], discountValue: rnd(900) }; });
      const b = { location: loc(), lines, customerId: c.id, ...(old && { saleId: old }) };
      const q = await h.call('POST', '/api/sales/quote', b);
      const debt = Math.floor(q.data.totalUzs / 3000) * 1000, half = Math.floor(q.data.totalUzs / 2000) * 1000;
      const usdPart = Math.round((q.data.totalUzs - debt - half) * 10000 / 12_650_00);
      b.payments = [rnd(2) ? { method: 'debt', amount: debt } : { method: 'debt_usd', amount: Math.round(debt * 10000 / 12_650_00) }, { method: 'card', amount: half }, { method: 'cash_usd', amount: usdPart }].filter((x) => x.amount);
      return b;
    };
    const pick = async (type) => { const x = (await h.get(`/api/operations?limit=200${type ? `&type=${type}` : ''}`)).rows; return x.length ? x[rnd(x.length)] : null; };
    switch (rnd(9)) {
      case 8: { const w = rnd(2), d = await h.get(`/api/customers/${c.id}`), a = ['cash_uzs', 'cash_usd'][rnd(2)]; const max = w ? d.debtUsd : Math.round(d.debt * 10000 / 12_650_00); if (max < 100) continue; const cents = 1 + rnd(max); r = await h.call('POST', '/api/payments', { customerId: c.id, debtCurrency: w ? 'USD' : 'UZS', account: a, amount: a === 'cash_usd' ? cents : Math.round(cents * 12650 / 100) }); break; }
      case 0: case 1: r = await h.call('POST', '/api/purchases', { location: loc(), currency: usd ? 'USD' : 'UZS', account: usd ? 'cash_usd' : 'cash_uzs', lines: [{ productId: p.id, qty: 1 + rnd(9), price: usd ? 3000 + rnd(3000) : 400_000 + rnd(400_000) }] }); break;
      case 2: case 3: r = await h.call('POST', '/api/sales', await saleBody()); break;
      case 4: r = await h.call('POST', '/api/transfers', { from: 'store', to: 'warehouse', lines: [{ productId: p.id, qty: 1 + rnd(3) }] }); break;
      case 5: { const s = await pick('sale'); if (!s) continue; const d = await h.get(`/api/operations/${s.id}`); r = await h.call('POST', '/api/returns', { saleId: s.id, method: ['card', 'cash_usd', 'debt', 'debt_usd'][rnd(4)], lines: [{ lineId: d.lines[0].id, qty: 1 + rnd(2) }] }); break; }
      case 6: { const s = await pick('sale'); if (!s) continue; r = await h.call('PUT', `/api/sales/${s.id}`, await saleBody(s.id)); break; }
      default: { const o = await pick(rnd(2) ? 'sale' : ''); if (!o || o.type === 'income') continue; r = await h.call('DELETE', `/api/operations/${o.id}`); }
    }
    assert.ok(r.status < 500, JSON.stringify(r.data));
    if (r.status === 200) good++;
    await h.consistent();
  }
  assert.ok(good > 150, `удачных операций: ${good}`);
  const y = await h.year(), sold = await h.get('/api/reports/sold?period=year');
  assert.equal(sold.total.grossUzs, y.grossUzs, 'отчёты согласованы');
});

test('долг в долларах: не зависит от курса, оплата в любой валюте', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 10, 30_00, { currency: 'USD' });
  const line = { productId: p.id, qty: 2, currency: 'USD', price: 60_25 };
  await h.fails('POST', '/api/sales', { location: 'store', lines: [line], payments: [{ method: 'debt_usd', amount: 120_50 }] }, /укажите покупателя/);
  const s = await h.post('/api/sales', { location: 'store', lines: [line], payments: [{ method: 'debt_usd', amount: 100_50 }, { method: 'cash_usd', amount: 20_00 }], customer: { name: 'Долларовый' } });
  const c = s.customerId, net = (await h.year()).netUzs;
  assert.deepEqual([await h.debt(c), await h.debtUsd(c)], [0, 100_50]);
  await h.put('/api/rate', { rateE2: 13_000_00 });
  assert.equal(await h.debtUsd(c), 100_50, 'курс вырос — долг в долларах прежний');
  const pay = (debtCurrency, account, amount) => h.post('/api/payments', { customerId: c, debtCurrency, account, amount });
  await h.fails('POST', '/api/payments', { customerId: c, debtCurrency: 'UZS', account: 'cash_uzs', amount: 1000 }, /нет долга в сумах/);
  await pay('USD', 'cash_usd', 50_50);
  assert.equal(await h.debtUsd(c), 50_00);
  await pay('USD', 'card', 260_000); // 20 $ по 13 000
  assert.equal(await h.debtUsd(c), 30_00);
  await h.fails('POST', '/api/payments', { customerId: c, debtCurrency: 'USD', account: 'cash_uzs', amount: 391_000 }, /больше долга/);
  await h.fails('DELETE', `/api/customers/${c}`, null, /числится долг/);
  const m = (await h.year()).money;
  assert.deepEqual([m.debtsUzs, m.debtsUsd, m.debtsTotalUzs], [0, 30_00, 390_000]);
  await h.fails('DELETE', `/api/operations/${s.id}`, null, /переплата 70,50/);
  await pay('USD', 'cash_uzs', 390_000);
  assert.deepEqual([await h.debtUsd(c), (await h.year()).netUzs], [0, net], 'оплата долга не меняет прибыль');
  // вся сумма в сумах при неровном курсе закрывает долг без остатка в центах
  await h.put('/api/rate', { rateE2: 12_837_00 });
  const s2 = await h.post('/api/sales', { location: 'store', lines: [{ ...line, qty: 1, price: 77_77 }], payments: [{ method: 'debt_usd', amount: 77_77 }], customerId: c });
  await pay('USD', 'cash_uzs', 998_000);
  assert.equal(await h.debtUsd(c), 0);
  assert.equal(s2.payments[0].method, 'debt_usd');
  // возврат уменьшает долг в долларах; долги в двух валютах не смешиваются
  const s3 = await h.post('/api/sales', { location: 'store', lines: [{ ...line, qty: 3, price: 33_33 }, { productId: p.id, qty: 1, currency: 'UZS', price: 500_000 }], payments: [{ method: 'debt_usd', amount: 99_99 }, { method: 'debt', amount: 500_000 }], customerId: c });
  await h.post('/api/returns', { saleId: s3.id, method: 'debt_usd', lines: [{ lineId: s3.lines[0].id, qty: 1 }] });
  assert.deepEqual([await h.debt(c), await h.debtUsd(c)], [500_000, 66_66]);
  await h.post('/api/returns', { saleId: s3.id, method: 'debt', lines: [{ lineId: s3.lines[1].id, qty: 1 }] });
  assert.deepEqual([await h.debt(c), await h.debtUsd(c)], [0, 66_66]);
  await h.consistent();
});
