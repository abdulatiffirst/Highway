// Денежные правила. Всё хранится целыми числами:
//   UZS  — целые сумы;  USD — центы;  курс — сотые доли сума за 1 $ (rateE2);
//   себестоимость — тийины (1/100 сума), чтобы не накапливалась ошибка округления.
export const UZS_STEP = 1000;

// a*b/c с обычным математическим округлением (половина — от нуля), без потери точности.
export function mulDiv(a, b, c) {
  const n = BigInt(a) * BigInt(b);
  const d = BigInt(c);
  const neg = n < 0n;
  const q = ((neg ? -n : n) * 2n + d) / (2n * d);
  return Number(neg ? -q : q);
}

export const roundUzs = (sum) => mulDiv(sum, 1, UZS_STEP) * UZS_STEP;
// Центы -> сумы, округление до 1000 на границе операции (один раз, из точного значения).
export const usdToUzs = (cents, rateE2) => mulDiv(cents, rateE2, 10000 * UZS_STEP) * UZS_STEP;
// Центы -> тийины, для себестоимости (без округления до 1000).
export const usdToTiyin = (cents, rateE2) => mulDiv(cents, rateE2, 100);
export const uzsToUsd = (sum, rateE2) => mulDiv(sum, 10000, rateE2);
export const tiyinToUzs = (t) => mulDiv(t, 1, 100 * UZS_STEP) * UZS_STEP;

const group = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
export function fmtUzs(sum) {
  return `${sum < 0 ? '−' : ''}${group(Math.abs(sum))}\u00a0сум`;
}
export function fmtUsd(cents) {
  const a = Math.abs(cents);
  return `${cents < 0 ? '−' : ''}${group(Math.floor(a / 100))},${String(a % 100).padStart(2, '0')}\u00a0$`;
}
export const fmtMoney = (amount, currency) => (currency === 'USD' ? fmtUsd(amount) : fmtUzs(amount));

export const ACCOUNTS = {
  cash_uzs: { name: 'Наличные UZS', currency: 'UZS' },
  cash_usd: { name: 'Наличные USD', currency: 'USD' },
  card: { name: 'Банковская карта', currency: 'UZS' },
  transfer: { name: 'Перевод на карту', currency: 'UZS' },
};
