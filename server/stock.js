// Складской учёт. Остатки, средневзвешенная себестоимость и движения товара всегда
// пересчитываются из списка операций по порядку времени, поэтому правка или удаление
// любой операции не может оставить «хвостов».
import { UserError } from './errors.js';
import { mulDiv, usdToTiyin } from './money.js';
import { fmtDateTime } from './validate.js';

export const LOCATIONS = { store: 'Магазин', warehouse: 'Склад' };
const IN_LOC = { store: 'в магазине', warehouse: 'на складе' };

export function rebuildProduct(db, productId) {
  const lines = db.all(
    `SELECT l.id, l.op_id, l.product_name, l.qty, l.currency, l.net, l.net_uzs, l.cost_t, l.source_line_id,
            o.type, o.location, o.to_location, o.occurred_at, o.rate_e2, o.number
     FROM op_lines l JOIN operations o ON o.id = l.op_id
     WHERE l.product_id = ? AND o.deleted_at IS NULL ORDER BY o.occurred_at, o.id, l.id`, productId);
  db.run('DELETE FROM stock_moves WHERE product_id = ?', productId);
  const qty = { store: 0, warehouse: 0 };
  let value = 0;
  const sold = new Map();

  const move = (l, loc, dq, dv) => {
    if (qty[loc] + dq < 0) {
      throw new UserError(
        `Недостаточно товара: «${l.product_name}». На ${fmtDateTime(l.occurred_at)} ${IN_LOC[loc]} есть ${qty[loc]} шт., а для операции ${l.number} нужно ${-dq} шт.`,
        { status: 409, code: 'stock' });
    }
    qty[loc] += dq;
    value += dv;
    db.insert('stock_moves', { op_id: l.op_id, line_id: l.id, product_id: productId, location: loc, qty: dq, balance: qty[loc], value_t: dv });
  };

  for (const l of lines) {
    const total = qty.store + qty.warehouse;
    let cost = 0;
    if (l.type === 'purchase') {
      cost = l.currency === 'USD' ? usdToTiyin(l.net, l.rate_e2) : l.net_uzs * 100;
      move(l, l.location, l.qty, cost);
    } else if (l.type === 'sale') {
      cost = total > l.qty ? mulDiv(value, l.qty, total) : value;
      move(l, l.location, -l.qty, -cost);
      sold.set(l.id, { qty: l.qty, cost, backQty: 0, backCost: 0 });
    } else if (l.type === 'return') {
      const s = sold.get(l.source_line_id);
      if (!s) throw new UserError(`Возврат ${l.number} не может быть раньше самой продажи. Проверьте даты.`, { status: 409, code: 'order' });
      s.backQty += l.qty;
      if (s.backQty > s.qty) throw new UserError(`Нельзя вернуть больше, чем продано: «${l.product_name}».`, { status: 409, code: 'return_qty' });
      cost = mulDiv(s.cost, s.backQty, s.qty) - s.backCost;
      s.backCost += cost;
      move(l, l.location, l.qty, cost);
    } else if (l.type === 'transfer') {
      cost = total > l.qty ? mulDiv(value, l.qty, total) : value;
      move(l, l.location, -l.qty, -cost);
      move(l, l.to_location, l.qty, cost);
    }
    if (cost !== l.cost_t) db.run('UPDATE op_lines SET cost_t = ? WHERE id = ?', cost, l.id);
  }
  // Если остаток вернулся у удалённого товара (возврат, удаление продажи) — товар снова виден в списке.
  db.run(`UPDATE products SET qty_store = ?1, qty_warehouse = ?2, value_t = ?3,
          deleted_at = CASE WHEN ?1 + ?2 > 0 THEN NULL ELSE deleted_at END WHERE id = ?4`,
    qty.store, qty.warehouse, value, productId);
}

export const rebuildProducts = (db, ids) => { for (const id of new Set(ids)) rebuildProduct(db, id); };
