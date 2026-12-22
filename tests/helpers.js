import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { Store } from '../server/backup.js';
import { createServer } from '../server/http.js';

// Каждый тест работает через настоящий HTTP-сервер и отдельный файл базы.
export async function start(t, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'highway-'))) {
  const errors = [];
  const store = new Store(dir);
  store.open();
  const server = createServer(store, { log: (m) => errors.push(m) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'X-Highway': '1', ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const ok = async (method, url, body) => { const r = await call(method, url, body); assert.equal(r.status, 200, `${method} ${url}: ${JSON.stringify(r.data)}`); return r.data; };
  const h = {
    dir, store, base, call, errors,
    get: (u) => ok('GET', u), post: (u, b) => ok('POST', u, b), put: (u, b) => ok('PUT', u, b), del: (u) => ok('DELETE', u),
    async fails(method, url, body, re) { const r = await call(method, url, body); assert.ok(r.status >= 400 && r.status < 500, `ожидалась ошибка: ${r.status} ${JSON.stringify(r.data)}`); if (re) assert.match(r.data.error, re); return r.data; },
    async money() { return (await h.get('/api/money')).balances; },
    async product(id) { return h.get(`/api/products/${id}`); },
    async debt(id) { return (await h.get(`/api/customers/${id}`)).debt; },
    async debtUsd(id) { return (await h.get(`/api/customers/${id}`)).debtUsd; },
    async year() { return h.get('/api/reports/finance?period=year'); },
    async makeProduct(o = {}) {
      const category = o.category || 'tire';
      const attrs = o.attrs || { size: `205/55 R${16 + (h.n = (h.n || 0) + 1)}` };
      const brand = await h.post('/api/brands', { category, name: o.brand || `Бренд ${h.n}` });
      const spec = await h.post('/api/specs', { category, attrs });
      return h.post('/api/products', { category, brandId: brand.id, specId: spec.id, sellUzs: 1_000_000, sellUsd: 80_00, ...o.fields });
    },
    buy: (productId, qty, price, o = {}) => h.post('/api/purchases', { location: 'store', currency: 'UZS', account: 'none', lines: [{ productId, qty, price }], ...o }),
    sell: (productId, qty, price, o = {}) => h.post('/api/sales', { location: 'store', lines: [{ productId, qty, price, currency: 'UZS' }], payments: [{ method: 'cash_uzs', amount: qty * price }], ...o }),
    async consistent() { checkInvariants(store.db); },
    async stop() { server.closeAllConnections(); await new Promise((r) => server.close(r)); store.close(); },
  };
  t.after(async () => { await h.stop(); fs.rmSync(dir, { recursive: true, force: true }); assert.deepEqual(errors, []); });
  await h.put('/api/rate', { rateE2: 12_650_00 });
  return h;
}

// Независимая сверка: пересчитываем всё другим способом и сравниваем.
export function checkInvariants(db) {
  for (const p of db.all('SELECT * FROM products')) {
    for (const [loc, col] of [['store', 'qty_store'], ['warehouse', 'qty_warehouse']]) {
      assert.equal(db.get('SELECT COALESCE(SUM(qty),0) s FROM stock_moves WHERE product_id=? AND location=?', p.id, loc).s, p[col], `остаток ${loc} товара ${p.id}`);
    }
    assert.equal(db.get('SELECT COALESCE(SUM(value_t),0) s FROM stock_moves WHERE product_id=?', p.id).s, p.value_t, 'стоимость склада');
    if (p.qty_store + p.qty_warehouse === 0) assert.equal(p.value_t, 0, 'пустой склад ничего не стоит');
  }
  // закуплено − себестоимость продаж = стоимость остатков, до тийина
  const c = (t) => db.get('SELECT COALESCE(SUM(cost_t),0) s FROM op_lines l JOIN operations o ON o.id=l.op_id WHERE o.type=? AND o.deleted_at IS NULL', t).s;
  assert.equal(c('purchase') - c('sale') + c('return'), db.get('SELECT COALESCE(SUM(value_t),0) s FROM products').s, 'баланс себестоимости');
  for (const s of db.all("SELECT * FROM operations WHERE type='sale' AND deleted_at IS NULL")) {
    const paid = db.get('SELECT (SELECT COALESCE(SUM(amount_uzs),0) FROM money_entries WHERE op_id=?1) + (SELECT COALESCE(SUM(amount_uzs),0) FROM debt_entries WHERE op_id=?1) s', s.id).s;
    assert.equal(paid, s.total_uzs, `оплата ${s.number}`);
    assert.equal(db.get('SELECT SUM(net_uzs) s FROM op_lines WHERE op_id=?', s.id).s, s.total_uzs, `строки ${s.number}`);
    assert.equal(s.total_uzs % 1000, 0);
  }
  for (const x of db.all('SELECT d.customer_id, SUM(d.amount) s FROM debt_entries d JOIN operations o ON o.id=d.op_id WHERE o.deleted_at IS NULL GROUP BY d.customer_id, d.currency')) assert.ok(x.s >= 0, 'долг не отрицательный');
  assert.equal(db.all('PRAGMA foreign_key_check').length, 0);
}
