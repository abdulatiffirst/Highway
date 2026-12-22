import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { UserError } from './errors.js';
import * as cat from './catalog.js';
import * as ops from './operations.js';
import * as rep from './reports.js';
import { inspect, listDrives } from './backup.js';

export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json; charset=utf-8' };
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function createServer(store, { log = console.error } = {}) {
  const routes = [];
  const on = (method, pattern, fn, o = {}) => routes.push({ method, re: new RegExp(`^${pattern.replace(':id', '(\\d{1,15})').replace(':name', '([\\w.-]+)')}$`), fn, ...o });
  const get = (p, fn, o) => on('GET', p, fn, o);
  const write = (method, p, fn, o) => on(method, p, fn, { write: true, ...o });
  const backup = { backup: true };

  get('/api/bootstrap', (c) => ({ version: VERSION, settings: cat.getSettings(c.db) }));
  get('/api/settings', (c) => cat.getSettings(c.db));
  write('PUT', '/api/settings', (c) => cat.saveSettings(c.db, c.body));
  write('PUT', '/api/rate', (c) => cat.setRate(c.db, c.body.rateE2));
  get('/api/rates', (c) => cat.rateHistory(c.db));

  get('/api/brands', (c) => cat.listBrands(c.db));
  write('POST', '/api/brands', (c) => cat.saveBrand(c.db, c.body));
  write('PUT', '/api/brands/:id', (c) => cat.saveBrand(c.db, c.body, c.id));
  write('DELETE', '/api/brands/:id', (c) => (cat.removeSoft(c.db, 'brands', c.id, 'Бренд не найден'), { ok: true }));
  get('/api/specs', (c) => cat.listSpecs(c.db));
  write('POST', '/api/specs', (c) => cat.saveSpec(c.db, c.body));
  write('PUT', '/api/specs/:id', (c) => cat.saveSpec(c.db, c.body, c.id));
  write('DELETE', '/api/specs/:id', (c) => (cat.removeSoft(c.db, 'specs', c.id, 'Характеристика не найдена'), { ok: true }));

  get('/api/products', (c) => cat.listProducts(c.db));
  get('/api/products/:id', (c) => cat.getProduct(c.db, c.id));
  write('POST', '/api/products', (c) => cat.saveProduct(c.db, c.body));
  write('PUT', '/api/products/:id', (c) => cat.saveProduct(c.db, c.body, c.id));
  write('DELETE', '/api/products/:id', (c) => (cat.deleteProduct(c.db, c.id), { ok: true }), backup);

  get('/api/customers', (c) => cat.listCustomers(c.db));
  get('/api/customers/:id', (c) => cat.getCustomer(c.db, c.id));
  write('POST', '/api/customers', (c) => cat.saveCustomer(c.db, c.body));
  write('PUT', '/api/customers/:id', (c) => cat.saveCustomer(c.db, c.body, c.id));
  write('DELETE', '/api/customers/:id', (c) => (cat.deleteCustomer(c.db, c.id), { ok: true }));
  get('/api/suppliers', (c) => cat.listSuppliers(c.db));
  write('POST', '/api/suppliers', (c) => cat.saveSupplier(c.db, c.body));
  write('PUT', '/api/suppliers/:id', (c) => cat.saveSupplier(c.db, c.body, c.id));
  write('DELETE', '/api/suppliers/:id', (c) => (cat.removeSoft(c.db, 'suppliers', c.id, 'Поставщик не найден'), { ok: true }));

  const once = (type, fn) => (c) => ops.findRepeated(c.db, type, c.body) ?? fn(c.db, c.body);
  // quote — это расчёт без записи; тело нужно только для передачи позиций.
  on('POST', '/api/sales/quote', (c) => ops.quoteSale(c.db, c.body));
  write('POST', '/api/sales', once('sale', ops.saveSale));
  write('PUT', '/api/sales/:id', (c) => ops.saveSale(c.db, c.body, c.id), backup);
  on('POST', '/api/returns/quote', (c) => ops.quoteReturn(c.db, c.body));
  write('POST', '/api/returns', once('return', ops.createReturn));
  write('POST', '/api/purchases', once('purchase', ops.savePurchase));
  write('PUT', '/api/purchases/:id', (c) => ops.savePurchase(c.db, c.body, c.id), backup);
  write('POST', '/api/transfers', once('transfer', ops.createTransfer));
  write('POST', '/api/expenses', once('expense', ops.createExpense));
  write('POST', '/api/incomes', once('income', ops.createIncome));
  write('POST', '/api/exchanges', once('exchange', ops.createExchange));
  write('POST', '/api/payments', once('payment', ops.createPayment));
  get('/api/operations', (c) => ops.listOperations(c.db, c.query));
  get('/api/operations/:id', (c) => ops.getOperation(c.db, c.id));
  write('DELETE', '/api/operations/:id', (c) => ops.deleteOperation(c.db, c.id), backup);

  get('/api/money', (c) => rep.moneyState(c.db));
  get('/api/reports/finance', (c) => rep.financialReport(c.db, c.query.period || 'day', c.query.date));
  get('/api/reports/sold', (c) => rep.soldReport(c.db, c.query.period || 'day', c.query.date, c.query.location));
  get('/api/reports/stock', (c) => rep.stockReport(c.db, c.query.location));
  get('/api/movements', (c) => rep.movements(c.db, c.query));

  // Эти маршруты работают и при повреждённой базе.
  const any = { anyState: true };
  get('/api/health', () => ({ app: 'highway', version: VERSION, state: store.db ? 'ok' : store.damaged ? 'damaged' : 'starting' }), any);
  get('/api/backups', () => store.list(), any);
  get('/api/backups/info/:name', (c) => { const f = store.pathOf(c.id); return { ...store.describe(c.id), ...inspect(f) }; }, any);
  get('/api/drives', () => listDrives(), any);
  on('POST', '/api/backups', () => { const b = store.create('manual'); store.prune(); return b; });
  on('POST', '/api/backups/export', (c) => store.exportTo(c.body.root));
  on('POST', '/api/backups/restore', (c) => {
    if (c.body.confirm !== true) throw new UserError('Нужно подтвердить восстановление.');
    return { ok: true, ...store.restore(c.body.source) };
  }, any);
  get('/api/backups/download/:name', async (c) => {
    const f = store.pathOf(c.id);
    c.res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(f).size, 'Content-Disposition': `attachment; filename="${c.id}"`, 'Cache-Control': 'no-store' });
    await pipeline(fs.createReadStream(f), c.res);
  }, { ...any, raw: true });
  on('POST', '/api/backups/upload', async (c) => {
    let size = 0;
    const limit = new Transform({ transform(chunk, _e, cb) { size += chunk.length; cb(size > 2 ** 30 ? new UserError('Файл слишком большой.') : null, chunk); } });
    try {
      await pipeline(c.req, limit, fs.createWriteStream(store.upload));
      return inspect(store.upload);
    } catch (e) { fs.rmSync(store.upload, { force: true }); throw e; }
  }, { ...any, stream: true });

  async function readJson(req) {
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new UserError('Неверный формат запроса.', { status: 415 });
    const parts = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 1_000_000) throw new UserError('Слишком большой запрос.', { status: 413 }); parts.push(c); }
    let body;
    try { body = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { throw new UserError('Неверный формат запроса.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new UserError('Неверный формат запроса.');
    return body;
  }
  const json = (res, status, data) => {
    const s = JSON.stringify(data);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(s), 'Cache-Control': 'no-store' });
    res.end(s);
  };

  async function api(req, res, url) {
    if (req.headers['sec-fetch-site'] === 'cross-site') throw new UserError('Доступ запрещён.', { status: 403 });
    if (req.method !== 'GET' && req.headers['x-highway'] !== '1') throw new UserError('Доступ запрещён.', { status: 403 });
    let m;
    const r = routes.find((x) => x.method === req.method && (m = x.re.exec(url.pathname)));
    if (!r) throw new UserError('Такой функции нет.', { status: 404 });
    const body = req.method === 'GET' || req.method === 'DELETE' || r.stream ? {} : await readJson(req);
    if (!r.anyState && !store.db) {
      throw store.damaged ? new UserError('Файл с данными повреждён. Нужно восстановить резервную копию.', { status: 503, code: 'damaged' })
        : new UserError('Программа запускается. Подождите несколько секунд.', { status: 503, code: 'starting' });
    }
    const c = { db: store.db, body, query: Object.fromEntries(url.searchParams), id: m[1] && (/^\d+$/.test(m[1]) ? Number(m[1]) : m[1]), req, res };
    if (r.backup) { store.create('before'); store.prune(); }
    const out = r.write ? store.db.tx(() => r.fn(c)) : await r.fn(c);
    if (!r.raw) json(res, 200, out);
  }
  function file(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new UserError('Доступ запрещён.', { status: 405 });
    let p;
    try { p = decodeURIComponent(url.pathname); } catch { p = '/'; }
    let f = path.normalize(path.join(WEB, p === '/' ? 'index.html' : p));
    if (!f.startsWith(WEB) || !MIME[path.extname(f)] || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    const data = fs.readFileSync(f);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)], 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      // Только этот компьютер. Проверка Host защищает от подмены адреса сайтами из интернета.
      const { port } = server.address();
      const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!LOOPBACK.has(req.socket.remoteAddress) || !hosts.includes(req.headers.host)) throw new UserError('Доступ запрещён.', { status: 403 });
      if (req.headers.origin && !hosts.includes(req.headers.origin.replace(/^http:\/\//, ''))) throw new UserError('Доступ запрещён.', { status: 403 });
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else file(req, res, url);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof UserError) return json(res, e.status, { error: e.message, code: e.code, field: e.field });
      log(`${req.method} ${req.url}: ${e.stack}`);
      const full = e.errcode === 13 || e.code === 'ENOSPC';
      json(res, 500, { error: full ? 'На диске закончилось место. Освободите место и повторите.' : 'Произошла ошибка, данные не изменены. Повторите действие. Если ошибка повторится, перезагрузите компьютер.', code: 'internal' });
    }
  });
  return server;
}
