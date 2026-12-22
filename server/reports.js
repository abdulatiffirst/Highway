import { mulDiv, tiyinToUzs, usdToUzs } from './money.js';
import { balances } from './operations.js';
import { getSettings, listProducts } from './catalog.js';
import { LOCATIONS } from './stock.js';
import * as v from './validate.js';

const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
export function periodRange(kind, date) {
  v.oneOf(kind, ['day', 'week', 'month', 'year'], 'Период');
  const s = v.day(date, 'Дата') || v.localIso().slice(0, 10);
  const [y, m, d] = s.split('-').map(Number);
  if (kind === 'day') return { from: s, to: s };
  if (kind === 'month') return { from: `${y}-${p2(m)}-01`, to: iso(new Date(Date.UTC(y, m, 0))) };
  if (kind === 'year') return { from: `${y}-01-01`, to: `${y}-12-31` };
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return { from: iso(new Date(Date.UTC(y, m - 1, d - dow))), to: iso(new Date(Date.UTC(y, m - 1, d - dow + 6))) };
}

// Прибыль считается только по историческим суммам операций; текущий курс здесь не участвует.
function finish(r) {
  const revenue = r.sales - r.returns;
  const cogs = tiyinToUzs(r.costT);
  const gross = revenue - cogs;
  return { salesUzs: r.sales, returnsUzs: r.returns, revenueUzs: revenue, cogsUzs: cogs, grossUzs: gross, expensesUzs: r.expenses, netUzs: gross - r.expenses };
}
export function profit(db, from, to) {
  const a = `${from}T00:00:00`, b = `${to}T23:59:59`;
  const line = (type) => db.get(`SELECT COALESCE(SUM(l.net_uzs),0) s, COALESCE(SUM(l.cost_t),0) c FROM op_lines l JOIN operations o ON o.id=l.op_id
    WHERE o.type=? AND o.deleted_at IS NULL AND o.occurred_at BETWEEN ? AND ?`, type, a, b);
  const sale = line('sale'), ret = line('return');
  const exp = db.get("SELECT COALESCE(SUM(total_uzs),0) s FROM operations WHERE type='expense' AND deleted_at IS NULL AND occurred_at BETWEEN ? AND ?", a, b).s;
  return finish({ sales: sale.s, returns: ret.s, costT: sale.c - ret.c, expenses: exp });
}
export function moneyState(db, until = null) {
  const b = balances(db, until);
  const { rateE2 } = getSettings(db);
  const debts = db.all(`SELECT d.currency, SUM(d.amount) s FROM debt_entries d JOIN operations o ON o.id=d.op_id WHERE o.deleted_at IS NULL AND (?1 IS NULL OR o.occurred_at<=?1) GROUP BY d.currency`, until);
  const owed = (cur) => debts.find((d) => d.currency === cur)?.s ?? 0;
  const debtsUzs = owed('UZS'), debtsUsd = owed('USD');
  const usdInUzs = rateE2 ? usdToUzs(b.cash_usd, rateE2) : 0;
  return { balances: b, rateE2, usdInUzs, totalUzs: b.cash_uzs + b.card + b.transfer + usdInUzs, debtsUzs, debtsUsd, debtsTotalUzs: debtsUzs + (rateE2 ? usdToUzs(debtsUsd, rateE2) : 0) };
}
export function financialReport(db, kind, date) {
  const { from, to } = periodRange(kind, date);
  const a = `${from}T00:00:00`, b = `${to}T23:59:59`;
  const step = kind === 'year' ? 7 : 10;
  const map = new Map();
  const rows = db.all(`SELECT substr(o.occurred_at,1,${step}) k, o.type, SUM(o.total_uzs) total, COALESCE(SUM((SELECT SUM(cost_t) FROM op_lines l WHERE l.op_id=o.id)),0) cost
    FROM operations o WHERE o.type IN ('sale','return','expense') AND o.deleted_at IS NULL AND o.occurred_at BETWEEN ? AND ? GROUP BY k, o.type ORDER BY k`, a, b);
  for (const r of rows) {
    const x = map.get(r.k) ?? { sales: 0, returns: 0, costT: 0, expenses: 0 };
    if (r.type === 'sale') { x.sales += r.total; x.costT += r.cost; }
    if (r.type === 'return') { x.returns += r.total; x.costT -= r.cost; }
    if (r.type === 'expense') x.expenses += r.total;
    map.set(r.k, x);
  }
  const flows = db.all(`SELECT m.account, COALESCE(SUM(CASE WHEN amount>0 THEN amount END),0) income, COALESCE(-SUM(CASE WHEN amount<0 THEN amount END),0) outcome
    FROM money_entries m JOIN operations o ON o.id=m.op_id WHERE o.deleted_at IS NULL AND o.occurred_at BETWEEN ? AND ? GROUP BY m.account`, a, b);
  const expenses = db.all(`SELECT currency, SUM(CASE WHEN currency='USD' THEN total_usd ELSE total_uzs END) amount FROM operations
    WHERE type='expense' AND deleted_at IS NULL AND occurred_at BETWEEN ? AND ? GROUP BY currency`, a, b);
  return {
    kind, from, to, ...profit(db, from, to), money: moneyState(db, b), flows,
    expensesByCurrency: { UZS: expenses.find((e) => e.currency === 'UZS')?.amount ?? 0, USD: expenses.find((e) => e.currency === 'USD')?.amount ?? 0 },
    breakdown: kind === 'day' ? [] : [...map].map(([key, x]) => ({ key, ...finish(x) })),
  };
}
export function soldReport(db, kind, date, location) {
  const { from, to } = periodRange(kind, date);
  if (location) v.oneOf(location, Object.keys(LOCATIONS), 'Место');
  const rows = db.all(`SELECT l.product_id productId, max(l.product_name) name, l.category,
      SUM(CASE WHEN o.type='sale' THEN l.qty ELSE 0 END) sold, SUM(CASE WHEN o.type='return' THEN l.qty ELSE 0 END) returned,
      SUM(CASE WHEN o.type='sale' THEN l.net_uzs ELSE -l.net_uzs END) revenue, SUM(CASE WHEN o.type='sale' THEN l.cost_t ELSE -l.cost_t END) costT
    FROM op_lines l JOIN operations o ON o.id=l.op_id
    WHERE o.type IN ('sale','return') AND o.deleted_at IS NULL AND o.occurred_at BETWEEN ? AND ? AND (? IS NULL OR o.location=?)
    GROUP BY l.product_id ORDER BY revenue DESC`, `${from}T00:00:00`, `${to}T23:59:59`, location || null, location || null);
  // Итог округляется один раз, из точной себестоимости, поэтому совпадает с финансовым отчётом.
  const revenue = rows.reduce((n, r) => n + r.revenue, 0);
  const cogs = tiyinToUzs(rows.reduce((n, r) => n + r.costT, 0));
  return {
    from, to, rows: rows.map(({ costT, ...r }) => ({ ...r, cogsUzs: tiyinToUzs(costT), grossUzs: r.revenue - tiyinToUzs(costT) })),
    total: { sold: rows.reduce((n, r) => n + r.sold, 0), returned: rows.reduce((n, r) => n + r.returned, 0), revenue, cogsUzs: cogs, grossUzs: revenue - cogs },
  };
}
export function stockReport(db, location) {
  if (location) v.oneOf(location, Object.keys(LOCATIONS), 'Место');
  let totalT = 0;
  const rows = listProducts(db).map((p) => {
    const qty = location === 'store' ? p.qtyStore : location === 'warehouse' ? p.qtyWarehouse : p.qty;
    // Склад = всё минус магазин, поэтому два отдельных отчёта в сумме дают общий.
    const store = p.qty ? mulDiv(p.valueT, p.qtyStore, p.qty) : 0;
    const valueT = location === 'store' ? store : location === 'warehouse' ? p.valueT - store : p.valueT;
    totalT += valueT;
    return { id: p.id, name: p.name, category: p.category, qtyStore: p.qtyStore, qtyWarehouse: p.qtyWarehouse, qty, minStock: p.minStock, low: p.low, avgCostT: p.qty ? mulDiv(p.valueT, 1, p.qty) : 0, valueUzs: tiyinToUzs(valueT) };
  });
  return { rows, totalQty: rows.reduce((n, r) => n + r.qty, 0), totalValueUzs: tiyinToUzs(totalT), lowCount: rows.filter((r) => r.low).length };
}
export function movements(db, q) {
  const w = ['o.deleted_at IS NULL'], a = [];
  if (q.productId) { w.push('m.product_id=?'); a.push(v.id(Number(q.productId), 'Товар')); }
  if (q.location) { w.push('m.location=?'); a.push(v.oneOf(q.location, Object.keys(LOCATIONS), 'Место')); }
  if (q.from) { w.push('o.occurred_at>=?'); a.push(`${v.day(q.from, 'С')}T00:00:00`); }
  if (q.to) { w.push('o.occurred_at<=?'); a.push(`${v.day(q.to, 'По')}T23:59:59`); }
  if (q.q) { w.push("ru(l.product_name) LIKE ? ESCAPE '\\'"); a.push(`%${String(q.q).trim().slice(0, 100).toLocaleLowerCase('ru').replaceAll('ё', 'е').replace(/[\\%_]/g, '\\$&')}%`); }
  const from = `FROM stock_moves m JOIN operations o ON o.id=m.op_id JOIN op_lines l ON l.id=m.line_id WHERE ${w.join(' AND ')}`;
  const total = db.get(`SELECT count(*) n ${from}`, ...a).n;
  const rows = db.all(`SELECT m.id, o.id opId, o.type, o.number, o.occurred_at occurredAt, l.product_name name, m.location, m.qty, m.balance ${from}
    ORDER BY o.occurred_at DESC, o.id DESC, l.id DESC, m.id DESC LIMIT ? OFFSET ?`, ...a, Math.min(Math.max(Number(q.limit) || 50, 1), 200), Math.max(Number(q.offset) || 0, 0));
  return { total, rows };
}
