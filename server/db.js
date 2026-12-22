import { DatabaseSync } from 'node:sqlite';

export const APPLICATION_ID = 0x48575931; // "HWY1"

// Миграции только добавляются в конец. Уже выпущенные менять нельзя.
export const MIGRATIONS = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT) STRICT;
  CREATE TABLE rate_history (id INTEGER PRIMARY KEY, rate_e2 INTEGER NOT NULL CHECK (rate_e2 > 0), set_at TEXT NOT NULL) STRICT;
  CREATE TABLE counters (type TEXT PRIMARY KEY, last INTEGER NOT NULL) STRICT;

  CREATE TABLE brands (
    id INTEGER PRIMARY KEY, category TEXT NOT NULL CHECK (category IN ('tire','battery','oil')),
    name TEXT NOT NULL, name_key TEXT NOT NULL, deleted_at TEXT) STRICT;
  CREATE UNIQUE INDEX ux_brands ON brands(category, name_key) WHERE deleted_at IS NULL;

  CREATE TABLE specs (
    id INTEGER PRIMARY KEY, category TEXT NOT NULL CHECK (category IN ('tire','battery','oil')),
    attrs TEXT NOT NULL, label TEXT NOT NULL, label_key TEXT NOT NULL, deleted_at TEXT) STRICT;
  CREATE UNIQUE INDEX ux_specs ON specs(category, label_key) WHERE deleted_at IS NULL;

  CREATE TABLE products (
    id INTEGER PRIMARY KEY, category TEXT NOT NULL CHECK (category IN ('tire','battery','oil')),
    brand_id INTEGER NOT NULL REFERENCES brands(id), spec_id INTEGER NOT NULL REFERENCES specs(id),
    model TEXT, buy_uzs INTEGER CHECK (buy_uzs >= 0), buy_usd INTEGER CHECK (buy_usd >= 0),
    sell_uzs INTEGER CHECK (sell_uzs >= 0), sell_usd INTEGER CHECK (sell_usd >= 0),
    min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0), description TEXT,
    qty_store INTEGER NOT NULL DEFAULT 0 CHECK (qty_store >= 0),
    qty_warehouse INTEGER NOT NULL DEFAULT 0 CHECK (qty_warehouse >= 0),
    value_t INTEGER NOT NULL DEFAULT 0 CHECK (value_t >= 0),
    created_at TEXT NOT NULL, deleted_at TEXT) STRICT;
  CREATE INDEX ix_products_brand ON products(brand_id);
  CREATE INDEX ix_products_spec ON products(spec_id);

  CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL, deleted_at TEXT) STRICT;
  CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, comment TEXT, created_at TEXT NOT NULL, deleted_at TEXT) STRICT;

  CREATE TABLE operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK (type IN ('sale','purchase','expense','return','payment','transfer','exchange','income')),
    number TEXT NOT NULL UNIQUE, request_id TEXT UNIQUE,
    occurred_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT, deleted_at TEXT,
    rate_e2 INTEGER NOT NULL CHECK (rate_e2 > 0),
    total_uzs INTEGER NOT NULL DEFAULT 0 CHECK (total_uzs >= 0),
    total_usd INTEGER, currency TEXT CHECK (currency IN ('UZS','USD')),
    location TEXT CHECK (location IN ('store','warehouse')), to_location TEXT CHECK (to_location IN ('store','warehouse')),
    customer_id INTEGER REFERENCES customers(id), customer_name TEXT, customer_phone TEXT,
    supplier_id INTEGER REFERENCES suppliers(id), supplier_name TEXT,
    source_op_id INTEGER REFERENCES operations(id), method TEXT, title TEXT, comment TEXT) STRICT;
  CREATE INDEX ix_ops_time ON operations(occurred_at, id);
  CREATE INDEX ix_ops_type ON operations(type, occurred_at);
  CREATE INDEX ix_ops_customer ON operations(customer_id);
  CREATE INDEX ix_ops_supplier ON operations(supplier_id);
  CREATE INDEX ix_ops_source ON operations(source_op_id);

  -- Снимок товара на момент операции: правки каталога историю не меняют.
  CREATE TABLE op_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT, op_id INTEGER NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    category TEXT NOT NULL, product_name TEXT NOT NULL, spec_label TEXT NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0), currency TEXT CHECK (currency IN ('UZS','USD')),
    price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
    discount_type TEXT CHECK (discount_type IN ('amount','percent')), discount_value INTEGER NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
    discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
    net INTEGER NOT NULL DEFAULT 0 CHECK (net >= 0), net_uzs INTEGER NOT NULL DEFAULT 0 CHECK (net_uzs >= 0),
    cost_t INTEGER NOT NULL DEFAULT 0 CHECK (cost_t >= 0),
    source_line_id INTEGER REFERENCES op_lines(id) ON DELETE SET NULL) STRICT;
  CREATE INDEX ix_lines_op ON op_lines(op_id);
  CREATE INDEX ix_lines_product ON op_lines(product_id);
  CREATE INDEX ix_lines_source ON op_lines(source_line_id);

  CREATE TABLE stock_moves (
    id INTEGER PRIMARY KEY, op_id INTEGER NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
    line_id INTEGER NOT NULL REFERENCES op_lines(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    location TEXT NOT NULL CHECK (location IN ('store','warehouse')),
    qty INTEGER NOT NULL CHECK (qty <> 0), balance INTEGER NOT NULL CHECK (balance >= 0), value_t INTEGER NOT NULL) STRICT;
  CREATE INDEX ix_moves_product ON stock_moves(product_id);
  CREATE INDEX ix_moves_op ON stock_moves(op_id);

  CREATE TABLE money_entries (
    id INTEGER PRIMARY KEY, op_id INTEGER NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
    account TEXT NOT NULL CHECK (account IN ('cash_uzs','cash_usd','card','transfer')),
    amount INTEGER NOT NULL CHECK (amount <> 0), amount_uzs INTEGER NOT NULL) STRICT;
  CREATE INDEX ix_money_op ON money_entries(op_id);
  CREATE INDEX ix_money_account ON money_entries(account);

  CREATE TABLE debt_entries (
    id INTEGER PRIMARY KEY, op_id INTEGER NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
    customer_id INTEGER NOT NULL REFERENCES customers(id), amount_uzs INTEGER NOT NULL CHECK (amount_uzs <> 0)) STRICT;
  CREATE INDEX ix_debt_op ON debt_entries(op_id);
  CREATE INDEX ix_debt_customer ON debt_entries(customer_id);
  `,
  // 2: долг ведётся отдельно в сумах и в долларах. amount — в валюте долга, amount_uzs — в сумах по курсу операции.
  `
  CREATE TABLE debt_entries_new (
    id INTEGER PRIMARY KEY, op_id INTEGER NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
    customer_id INTEGER NOT NULL REFERENCES customers(id), currency TEXT NOT NULL CHECK (currency IN ('UZS','USD')),
    amount INTEGER NOT NULL CHECK (amount <> 0), amount_uzs INTEGER NOT NULL) STRICT;
  INSERT INTO debt_entries_new (id, op_id, customer_id, currency, amount, amount_uzs) SELECT id, op_id, customer_id, 'UZS', amount_uzs, amount_uzs FROM debt_entries;
  DROP TABLE debt_entries;
  ALTER TABLE debt_entries_new RENAME TO debt_entries;
  CREATE INDEX ix_debt_op ON debt_entries(op_id);
  CREATE INDEX ix_debt_customer ON debt_entries(customer_id);
  `,
];

export const lower = (s) => (s === null || s === undefined ? '' : String(s).toLocaleLowerCase('ru').replaceAll('ё', 'е'));

export class Database {
  constructor(file, { beforeMigrate } = {}) {
    this.file = file;
    this.cache = new Map();
    this.raw = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000 });
    try {
      this.raw.function('ru', { deterministic: true }, lower);
      this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
      this.migrate(beforeMigrate);
    } catch (e) { this.close(); throw e; }
  }
  migrate(beforeMigrate) {
    const version = this.raw.prepare('PRAGMA user_version').get().user_version;
    const tables = this.raw.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table'").get().n;
    const appId = this.raw.prepare('PRAGMA application_id').get().application_id;
    if (tables && appId !== APPLICATION_ID) throw new Error('Файл базы данных не принадлежит программе Highway');
    if (version > MIGRATIONS.length) throw new Error('База данных создана более новой версией Highway. Установите новую версию программы.');
    if (version === MIGRATIONS.length) return;
    if (version > 0) beforeMigrate?.(this);
    this.tx(() => {
      for (let v = version; v < MIGRATIONS.length; v++) this.raw.exec(MIGRATIONS[v]);
      this.raw.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${MIGRATIONS.length};`);
    });
  }
  prep(sql) {
    let s = this.cache.get(sql);
    if (!s) this.cache.set(sql, (s = this.raw.prepare(sql)));
    return s;
  }
  get(sql, ...a) { return this.prep(sql).get(...a); }
  all(sql, ...a) { return this.prep(sql).all(...a); }
  run(sql, ...a) { return this.prep(sql).run(...a); }
  insert(table, row) {
    const k = Object.keys(row);
    return Number(this.run(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`, ...Object.values(row)).lastInsertRowid);
  }
  update(table, id, row) {
    const k = Object.keys(row);
    this.run(`UPDATE ${table} SET ${k.map((x) => `${x}=?`).join(',')} WHERE id=?`, ...Object.values(row), id);
  }
  tx(fn) {
    if (this.raw.isTransaction) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      if (this.raw.isTransaction) this.raw.exec('ROLLBACK');
      throw e;
    }
  }
  close() {
    this.cache.clear();
    if (this.raw.isOpen) this.raw.close();
  }
}
