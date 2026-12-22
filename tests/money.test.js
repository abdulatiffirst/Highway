import test from 'node:test';
import assert from 'node:assert/strict';
import { roundUzs, usdToUzs, uzsToUsd, mulDiv, tiyinToUzs, fmtUsd } from '../server/money.js';

test('округление сумов до 1000 по обычным правилам', () => {
  assert.deepEqual([499, 500, 1499, 1500, 0, -500, -499].map(roundUzs), [0, 1000, 1000, 2000, 0, -1000, 0].map((x) => x || 0));
});
test('доллары переводятся в сумы с одним округлением', () => {
  assert.equal(usdToUzs(100_00, 12_650_00), 1_265_000);
  assert.equal(usdToUzs(45_50, 12_650_00), 576_000); // 575 575
  assert.equal(usdToUzs(1, 12_650_00), 0);
  assert.equal(uzsToUsd(1_000_000, 12_650_00), 79_05);
});
test('остаток, переведённый в доллары, всегда закрывает сумму точно', () => {
  for (let i = 1; i < 5000; i += 7) for (const r of [9_999_99, 12_650_00, 13_123_45]) assert.equal(usdToUzs(uzsToUsd(i * 1000, r), r), i * 1000);
});
test('большие числа считаются точно', () => {
  assert.equal(mulDiv(9_007_199_254_740_991, 3, 3), 9_007_199_254_740_991);
  assert.equal(tiyinToUzs(149_999), 1000);
  assert.equal(fmtUsd(-123456), '−1\u00a0234,56\u00a0$');
});
