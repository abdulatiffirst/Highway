import { UserError, notFound } from './errors.js';
import { lower } from './db.js';
import * as v from './validate.js';

export const CATEGORIES = { tire: 'Шины', battery: 'Аккумуляторы', oil: 'Масла' };
const CAT = Object.keys(CATEGORIES);
const OIL = { motor: 'Моторное', transmission: 'Трансмиссионное' };
const now = () => v.localIso();

// ---------- бренды ----------
export const listBrands = (db) => db.all('SELECT id, category, name FROM brands WHERE deleted_at IS NULL ORDER BY category, name_key');
export function saveBrand(db, body, id = null) {
  const old = id ? db.get('SELECT * FROM brands WHERE id=? AND deleted_at IS NULL', id) : null;
  if (id && !old) throw notFound('Бренд не найден');
  const category = old ? old.category : v.oneOf(body.category, CAT, 'Категория');
  const name = v.text(body.name, 'Бренд', { required: true, max: 60 });
  const key = lower(name);
  const dup = db.get('SELECT id FROM brands WHERE category=? AND name_key=? AND deleted_at IS NULL', category, key);
  if (dup && dup.id !== id) throw new UserError(`Бренд «${name}» уже есть в списке.`, { status: 409, code: 'duplicate' });
  if (id) db.update('brands', id, { name, name_key: key });
  else id = db.insert('brands', { category, name, name_key: key });
  return { id, category, name };
}

// ---------- характеристики ----------
const upSize = (s) => s.toUpperCase().replace(/\s*\/\s*/g, '/').replace(/\s*R\s*(?=\d)/, ' R').replace(/^\s+/, '');
function specFrom(category, a = {}) {
  if (!a || typeof a !== 'object') throw new UserError('Характеристика заполнена неверно.');
  if (category === 'tire') {
    // Р и С легко набрать кириллицей — приводим к латинице, чтобы не появлялись двойники.
    const size = upSize(v.text(a.size, 'Размер шины', { required: true, max: 40 }).replace(/[РрRr]/g, 'R').replace(/[Сс]/g, 'C'));
    return { attrs: { size }, label: size };
  }
  if (category === 'battery') {
    const attrs = {
      capacity: v.int(a.capacity, 'Ёмкость, А·ч', { min: 1, max: 10000 }),
      tech: v.text(a.tech, 'Тип', { max: 40 }),
      dims: v.text(a.dims, 'Размеры', { max: 40 }),
      polarity: v.text(a.polarity, 'Полярность', { max: 40 }),
    };
    return { attrs, label: [`${attrs.capacity} А·ч`, attrs.tech, attrs.dims, attrs.polarity].filter(Boolean).join(', ') };
  }
  const volume = v.text(a.volume, 'Объём, л', { required: true, max: 10 }).replace('.', ',');
  if (!/^\d{1,4}(,\d{1,3})?$/.test(volume) || Number(volume.replace(',', '.')) <= 0) throw new UserError('Объём укажите числом в литрах, например 4 или 0,5.', { field: 'Объём, л' });
  const attrs = {
    oilType: v.oneOf(a.oilType, Object.keys(OIL), 'Вид масла'),
    viscosity: v.text(a.viscosity, 'Вязкость', { required: true, max: 20 }).toUpperCase(),
    standard: v.text(a.standard, 'Стандарт', { max: 60 }),
    volume,
  };
  return { attrs, label: [OIL[attrs.oilType], attrs.viscosity, attrs.standard, `${volume} л`].filter(Boolean).join(', ') };
}
export const listSpecs = (db) => db.all('SELECT id, category, attrs, label FROM specs WHERE deleted_at IS NULL ORDER BY category, label_key')
  .map((s) => ({ ...s, attrs: JSON.parse(s.attrs) }));
export function saveSpec(db, body, id = null) {
  const old = id ? db.get('SELECT * FROM specs WHERE id=? AND deleted_at IS NULL', id) : null;
  if (id && !old) throw notFound('Характеристика не найдена');
  const category = old ? old.category : v.oneOf(body.category, CAT, 'Категория');
  const { attrs, label } = specFrom(category, body.attrs);
  const key = lower(label);
  const dup = db.get('SELECT id FROM specs WHERE category=? AND label_key=? AND deleted_at IS NULL', category, key);
  if (dup && dup.id !== id) throw new UserError(`«${label}» уже есть в списке.`, { status: 409, code: 'duplicate' });
  const row = { attrs: JSON.stringify(attrs), label, label_key: key };
  if (id) db.update('specs', id, row);
  else id = db.insert('specs', { category, ...row });
  return { id, category, attrs, label };
}
export function removeSoft(db, table, id, what) {
  if (!db.run(`UPDATE ${table} SET deleted_at=? WHERE id=? AND deleted_at IS NULL`, now(), id).changes) throw notFound(what);
}

// ---------- товары ----------
export function productName(p) {
  const kind = { tire: 'Шина', battery: 'Аккумулятор', oil: 'Масло' }[p.category];
  return [kind, p.brand, p.model, p.spec].filter(Boolean).join(' ');
}
const P = `SELECT p.*, b.name brand, s.label spec FROM products p JOIN brands b ON b.id=p.brand_id JOIN specs s ON s.id=p.spec_id`;
function view(p) {
  const qty = p.qty_store + p.qty_warehouse;
  return {
    id: p.id, category: p.category, brandId: p.brand_id, specId: p.spec_id, brand: p.brand, spec: p.spec, model: p.model,
    name: productName(p), buyUzs: p.buy_uzs, buyUsd: p.buy_usd, sellUzs: p.sell_uzs, sellUsd: p.sell_usd,
    minStock: p.min_stock, description: p.description, qtyStore: p.qty_store, qtyWarehouse: p.qty_warehouse, qty,
    low: p.min_stock > 0 && qty <= p.min_stock, valueT: p.value_t, deleted: !!p.deleted_at,
  };
}
export const listProducts = (db) => db.all(`${P} WHERE p.deleted_at IS NULL ORDER BY p.category, s.label_key, b.name_key, p.id`).map(view);
export function getProduct(db, id) {
  const p = db.get(`${P} WHERE p.id=?`, id);
  if (!p) throw notFound('Товар не найден');
  return view(p);
}
export function saveProduct(db, body, id = null) {
  const old = id ? db.get('SELECT * FROM products WHERE id=? AND deleted_at IS NULL', id) : null;
  if (id && !old) throw notFound('Товар не найден');
  const category = old ? old.category : v.oneOf(body.category, CAT, 'Категория');
  const brandId = v.id(body.brandId, 'Бренд');
  const specId = v.id(body.specId, 'Характеристика');
  const refOk = (table, refId, oldId) => refId === oldId || db.get(`SELECT 1 x FROM ${table} WHERE id=? AND category=? AND deleted_at IS NULL`, refId, category);
  if (!refOk('brands', brandId, old?.brand_id)) throw new UserError('Выберите бренд из списка.', { field: 'Бренд' });
  if (!refOk('specs', specId, old?.spec_id)) throw new UserError('Выберите характеристику из списка.', { field: 'Характеристика' });
  const opt = { min: 0, required: false };
  const row = {
    brand_id: brandId, spec_id: specId, model: v.text(body.model, 'Модель', { max: 80 }),
    buy_uzs: v.amount(body.buyUzs, 'UZS', 'Цена закупки, сум', opt), buy_usd: v.amount(body.buyUsd, 'USD', 'Цена закупки, $', opt),
    sell_uzs: v.amount(body.sellUzs, 'UZS', 'Цена продажи, сум', opt), sell_usd: v.amount(body.sellUsd, 'USD', 'Цена продажи, $', opt),
    min_stock: v.int(body.minStock ?? 0, 'Минимальный остаток', { min: 0, max: 100000 }),
    description: v.text(body.description, 'Описание', { max: 500 }),
  };
  if (!row.sell_uzs && !row.sell_usd) throw new UserError('Укажите цену продажи — в сумах или в долларах.', { field: 'Цена продажи' });
  const dup = db.all('SELECT id, model FROM products WHERE brand_id=? AND spec_id=? AND deleted_at IS NULL', brandId, specId)
    .find((x) => x.id !== id && lower(x.model) === lower(row.model));
  if (dup) throw new UserError('Такой товар уже есть в списке. Измените его или укажите другую модель.', { status: 409, code: 'duplicate' });
  if (id) db.update('products', id, row);
  else id = db.insert('products', { category, ...row, created_at: now() });
  return getProduct(db, id);
}
export function deleteProduct(db, id) {
  const p = getProduct(db, id);
  if (p.deleted) throw notFound('Товар не найден');
  if (p.qty > 0) throw new UserError(`Товар нельзя удалить, пока он есть в наличии: ${p.qty} шт. Сначала продайте остаток или удалите ошибочную закупку.`, { status: 409, code: 'has_stock' });
  db.update('products', id, { deleted_at: now() });
}

// ---------- покупатели и поставщики ----------
const debtSql = (cur) => `(SELECT COALESCE(SUM(d.amount),0) FROM debt_entries d JOIN operations o ON o.id=d.op_id WHERE d.customer_id=c.id AND d.currency='${cur}' AND o.deleted_at IS NULL)`;
const DEBT = `${debtSql('UZS')} debt, ${debtSql('USD')} debtUsd`;
export const listCustomers = (db) => db.all(`SELECT c.id, c.name, c.phone, ${DEBT} FROM customers c WHERE c.deleted_at IS NULL ORDER BY ru(c.name), c.id`);
export function getCustomer(db, id) {
  const c = db.get(`SELECT c.id, c.name, c.phone, c.deleted_at, ${DEBT} FROM customers c WHERE c.id=?`, id);
  if (!c) throw notFound('Покупатель не найден');
  return c;
}
export function saveCustomer(db, body, id = null) {
  if (id && getCustomer(db, id).deleted_at) throw notFound('Покупатель не найден');
  const row = { name: v.text(body.name, 'Имя покупателя', { required: true, max: 100 }), phone: v.text(body.phone, 'Телефон', { max: 40 }) };
  const dup = db.all('SELECT id, name, phone FROM customers WHERE deleted_at IS NULL').find((c) => c.id !== id && lower(c.name) === lower(row.name) && (c.phone || '').replace(/\D/g, '') === (row.phone || '').replace(/\D/g, ''));
  if (dup) throw new UserError('Покупатель с таким именем и телефоном уже есть. Выберите его из списка.', { status: 409, code: 'duplicate' });
  if (id) db.update('customers', id, row);
  else id = db.insert('customers', { ...row, created_at: now() });
  return getCustomer(db, id);
}
export function deleteCustomer(db, id) {
  const c = getCustomer(db, id);
  if (c.debt > 0 || c.debtUsd > 0) throw new UserError('Покупателя нельзя удалить: за ним числится долг. Сначала примите оплату долга.', { status: 409, code: 'has_debt' });
  removeSoft(db, 'customers', id, 'Покупатель не найден');
}
export const listSuppliers = (db) => db.all('SELECT id, name, phone, comment FROM suppliers WHERE deleted_at IS NULL ORDER BY ru(name), id');
export function saveSupplier(db, body, id = null) {
  if (id && !db.get('SELECT 1 x FROM suppliers WHERE id=? AND deleted_at IS NULL', id)) throw notFound('Поставщик не найден');
  const row = { name: v.text(body.name, 'Название поставщика', { required: true, max: 100 }), phone: v.text(body.phone, 'Телефон', { max: 40 }), comment: v.text(body.comment, 'Комментарий', { max: 500 }) };
  if (id) db.update('suppliers', id, row);
  else id = db.insert('suppliers', { ...row, created_at: now() });
  return { id, ...row };
}

// ---------- настройки ----------
export function getSettings(db) {
  const s = Object.fromEntries(db.all('SELECT key, value FROM settings').map((r) => [r.key, r.value]));
  const last = db.get('SELECT set_at FROM rate_history ORDER BY id DESC LIMIT 1');
  return { shopName: s.shop_name || '', rateE2: s.rate_e2 ? Number(s.rate_e2) : null, rateSetAt: last?.set_at ?? null, defaultMinStock: Number(s.default_min_stock || 0) };
}
const put = (db, key, value) => db.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));
export function setRate(db, rateE2) {
  v.rate(rateE2);
  put(db, 'rate_e2', rateE2);
  db.insert('rate_history', { rate_e2: rateE2, set_at: now() });
  return getSettings(db);
}
export function saveSettings(db, body) {
  put(db, 'shop_name', v.text(body.shopName, 'Название магазина', { max: 80 }) || '');
  put(db, 'default_min_stock', v.int(body.defaultMinStock ?? 0, 'Минимальный остаток', { min: 0, max: 100000 }));
  return getSettings(db);
}
export const rateHistory = (db) => db.all('SELECT rate_e2 rateE2, set_at setAt FROM rate_history ORDER BY id DESC LIMIT 20');
