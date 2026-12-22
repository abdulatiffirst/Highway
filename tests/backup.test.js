import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { start, checkInvariants } from './helpers.js';
import { Store, inspect } from '../server/backup.js';
import { DatabaseSync } from 'node:sqlite';
import { APPLICATION_ID, Database, MIGRATIONS } from '../server/db.js';

const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'highway-b-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d; };

test('ежедневная копия одна в день, хранится 7 дней', async (t) => {
  const h = await start(t);
  h.store.daily(); h.store.daily();
  const list = h.store.list();
  assert.equal(list.filter((b) => b.kind === 'auto').length, 1);
  const src = path.join(h.store.backups, list[0].name);
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  for (let i = 1; i <= 10; i++) for (const k of ['auto', 'before']) fs.copyFileSync(src, path.join(h.store.backups, `highway_${k}_${day(i)}_10-00-00.db`));
  h.store.prune();
  assert.equal(h.store.list().filter((b) => b.kind === 'auto').length, 7);
  assert.equal(h.store.list().filter((b) => b.kind === 'before').length, 6);
  // программой не пользовались месяц — последняя копия остаётся
  const bytes = fs.readFileSync(src);
  for (const b of h.store.list()) fs.rmSync(path.join(h.store.backups, b.name));
  for (const n of [30, 31]) fs.writeFileSync(path.join(h.store.backups, `highway_auto_${day(n)}_10-00-00.db`), bytes);
  h.store.prune();
  assert.deepEqual(h.store.list().map((b) => b.createdAt.slice(0, 10)), [day(30)]);
});

test('копия перед удалением; восстановление через программу', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 5, 500_000);
  const s = await h.sell(p.id, 2, 1_000_000);
  await h.del(`/api/operations/${s.id}`);
  const b = (await h.get('/api/backups')).find((x) => x.kind === 'before');
  const info = await h.get(`/api/backups/info/${b.name}`);
  assert.deepEqual([info.operations, info.products], [2, 1]);
  await h.fails('POST', '/api/backups/restore', { source: b.name }, /подтвердить/);
  const r = await h.post('/api/backups/restore', { source: b.name, confirm: true });
  assert.match(r.safety, /^highway_safety_/);
  assert.equal((await h.money()).cash_uzs, 2_000_000);
  await h.consistent();
  await h.post('/api/backups/restore', { source: r.safety, confirm: true });
  assert.equal((await h.money()).cash_uzs, 0);
  assert.equal((await h.sell(p.id, 1, 1_000_000)).number, 'SALE-0002');
  assert.ok(!fs.existsSync(`${h.store.file}.old`) && !fs.existsSync(`${h.store.file}.new`));
});

test('повреждённые и чужие файлы не восстанавливаются', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  const up = (buf) => fetch(`${h.base}/api/backups/upload`, { method: 'POST', headers: { 'X-Highway': '1' }, body: buf });
  assert.equal((await up(Buffer.from('не база'))).status, 400);
  const good = await h.post('/api/backups', {});
  const bytes = fs.readFileSync(path.join(h.store.backups, good.name));
  const bad = Buffer.from(bytes); bad.fill(0x5a, 4096, 20000);
  assert.equal((await up(bad)).status, 400);
  const badName = 'highway_manual_2026-01-01_00-00-00.db';
  fs.writeFileSync(path.join(h.store.backups, badName), bad);
  await h.fails('POST', '/api/backups/restore', { source: badName, confirm: true }, /повреждён/);
  await h.fails('POST', '/api/backups/restore', { source: '..\\highway.db', confirm: true }, /не найдена/);
  assert.equal((await h.get('/api/products')).length, 1);
  await h.del(`/api/products/${p.id}`);
  assert.equal((await up(bytes)).status, 200);
  await h.post('/api/backups/restore', { source: 'upload', confirm: true });
  assert.equal((await h.get('/api/products')).length, 1);
});

test('выгрузка на внешний диск проверяется', async (t) => {
  const h = await start(t);
  const out = temp(t);
  const b = await h.post('/api/backups', {});
  const r = h.store.copyOut(b, path.join(out, 'Highway копии'));
  assert.equal(inspect(r.file).operations, 0);
  assert.ok(Array.isArray(await h.get('/api/drives')), 'список дисков получен без ошибки');
  await h.fails('POST', '/api/backups/export', { root: 'Q:\\' }, /Диск не найден/);
  const dl = await fetch(`${h.base}/api/backups/download/${b.name}`);
  assert.equal((await dl.arrayBuffer()).byteLength, b.size);
});

test('прерванное восстановление возвращает прежнюю базу', async (t) => {
  const dir = temp(t);
  let s = new Store(dir); s.open(); s.db.insert('customers', { name: 'Есть', created_at: 'x' }); s.close();
  fs.renameSync(s.file, `${s.file}.old`); fs.writeFileSync(`${s.file}.new`, 'половина файла');
  s = new Store(dir); s.open();
  assert.equal(s.db.get('SELECT name FROM customers').name, 'Есть');
  s.close();
});

test('повреждённая база: данные не затираются, копия восстанавливается', async (t) => {
  const dir = temp(t);
  let s = new Store(dir); s.open(); s.db.insert('customers', { name: 'Из копии', created_at: 'x' });
  const b = s.create('auto'); s.close();
  fs.writeFileSync(s.file, 'мусор'.repeat(1000));
  s = new Store(dir); s.open();
  assert.equal(s.damaged, true); assert.equal(s.db, null);
  s.restore(b.name);
  assert.equal(s.damaged, false);
  assert.equal(s.db.get('SELECT name FROM customers').name, 'Из копии');
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('damaged_')));
  s.close();
});

test('чужая или более новая база не изменяется', async (t) => {
  const dir = temp(t), f = path.join(dir, 'x.db');
  const db = new Database(f); db.raw.exec('PRAGMA user_version = 999'); db.close();
  assert.throws(() => new Database(f), /новой версией/);
});

test('ошибка посреди операции откатывает всё', async (t) => {
  const h = await start(t);
  const p = await h.makeProduct();
  await h.buy(p.id, 5, 500_000);
  const { db } = h.store;
  const insert = db.insert.bind(db);
  db.insert = (table, row) => { if (table === 'stock_moves') throw new Error('сбой'); return insert(table, row); };
  const r = await h.call('POST', '/api/sales', { location: 'store', lines: [{ productId: p.id, qty: 1, currency: 'UZS', price: 1_000_000 }], payments: [{ method: 'cash_uzs', amount: 1_000_000 }] });
  assert.equal(r.status, 500); assert.match(r.data.error, /данные не изменены/);
  db.insert = insert;
  assert.equal(h.errors.splice(0).length, 1);
  assert.equal((await h.money()).cash_uzs, 0);
  assert.equal((await h.product(p.id)).qty, 5);
  assert.equal((await h.sell(p.id, 1, 1_000_000)).number, 'SALE-0001');
  await h.consistent();
});

test('внезапное завершение процесса во время записи: база цела', async (t) => {
  const dir = temp(t), port = 39417;
  const run = () => spawn(process.execPath, ['server/main.js'], { env: { ...process.env, HIGHWAY_DATA: dir, HIGHWAY_PORT: String(port) }, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  const send = (m, u, b) => fetch(url + u, { method: m, headers: { 'X-Highway': '1', 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) }).then((r) => r.json());
  const up = async () => { for (let i = 0; i < 100; i++) { try { if ((await send('GET', '/api/health')).state === 'ok') return; } catch { /* ещё не запустилась */ } await new Promise((r) => setTimeout(r, 100)); } throw new Error('не запустилась'); };
  let child = run();
  t.after(() => child.kill('SIGKILL'));
  await up();
  await send('PUT', '/api/rate', { rateE2: 12_650_00 });
  let saved = 0;
  for (let round = 0; round < 3; round++) {
    const before = saved;
    const flood = Array.from({ length: 200 }, () => send('POST', '/api/incomes', { account: 'cash_uzs', amount: 1000 }).then((r) => { if (r.id) saved++; }).catch(() => {}));
    for (let i = 0; i < 500 && saved < before + 5; i++) await new Promise((r) => setTimeout(r, 10)); // записи уже идут — обрываем
    const gone = new Promise((r) => child.on('exit', r)); child.kill('SIGKILL'); await gone; await Promise.all(flood);
    child = run(); await up();
  }
  const { total } = await send('GET', '/api/operations');
  assert.ok(total >= saved && saved > 0, `подтверждено ${saved}, найдено ${total}`);
  assert.equal((await send('GET', '/api/money')).balances.cash_uzs, total * 1000);
  // второй экземпляр не запускается
  const second = run(); assert.equal(await new Promise((r) => second.on('exit', r)), 3);
  const gone = new Promise((r) => child.on('exit', r)); child.kill(); await gone;
  const db = new Database(path.join(dir, 'highway.db')); checkInvariants(db); db.close();
});

test('доступ только со своего компьютера и из своего окна', async (t) => {
  const h = await start(t);
  const port = new URL(h.base).port;
  const raw = (headers, method = 'GET', p = '/api/settings') => new Promise((res, rej) => { const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (x) => { x.resume(); res(x.statusCode); }); r.on('error', rej); r.end(); });
  assert.equal(await raw({ Host: 'evil.com' }), 403);
  assert.equal(await raw({ Origin: 'http://evil.com' }), 403);
  assert.equal(await raw({ 'Content-Type': 'application/json' }, 'PUT'), 403);
  assert.equal(await raw({ 'X-Highway': '1', 'Content-Type': 'text/plain' }, 'PUT'), 415);
  assert.equal(await raw({}, 'GET', '/..%2fserver%2fdb.js'), 404);
  assert.equal(await raw({}, 'GET', '/%2e%2e/package.json'), 404);
  const ip = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal)?.address;
  if (ip) await assert.rejects(new Promise((res, rej) => { const r = http.get({ host: ip, port, timeout: 1500 }, res); r.on('error', rej); r.on('timeout', () => r.destroy(new Error('timeout'))); }));
});

test('обновление базы версии 1: долги сохраняются, копия делается заранее', async (t) => {
  const dir = temp(t), f = path.join(dir, 'highway.db');
  const v1 = new DatabaseSync(f);
  v1.exec(`${MIGRATIONS[0]}; PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = 1;
    INSERT INTO customers VALUES (1,'Али',NULL,'x',NULL);
    INSERT INTO operations (id,type,number,occurred_at,created_at,rate_e2,total_uzs) VALUES (1,'sale','SALE-0001','2026-01-01T10:00:00','x',1265000,500000),(2,'payment','PAYMENT-0001','2026-01-02T10:00:00','x',1265000,200000);
    INSERT INTO debt_entries VALUES (1,1,1,500000),(2,2,1,-200000);`);
  v1.close();
  const s = new Store(dir); s.open();
  assert.deepEqual(s.db.all('SELECT currency, amount, amount_uzs FROM debt_entries ORDER BY id').map((x) => Object.values(x)), [['UZS', 500000, 500000], ['UZS', -200000, -200000]]);
  const old = s.list().find((b) => b.kind === 'update');
  assert.ok(old);
  s.restore(old.name); // копия прежней версии восстанавливается и обновляется
  assert.equal(s.db.get('SELECT SUM(amount) s FROM debt_entries').s, 300000);
  s.close();
});
