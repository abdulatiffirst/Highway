import { UserError } from './errors.js';

const bad = (msg, field) => { throw new UserError(msg, { field }); };
export const MAX_UZS = 1_000_000_000_000;
export const MAX_USD = 100_000_000_00;

export function int(v, name, { min = 0, max = MAX_UZS, required = true } = {}) {
  if (v === null || v === undefined || v === '') {
    if (required) bad(`Заполните поле «${name}».`, name);
    return null;
  }
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) bad(`Поле «${name}»: нужно ввести число.`, name);
  if (v < min) bad(min === 1 || min === 0 ? `Поле «${name}»: число должно быть ${min === 1 ? 'больше нуля' : 'не меньше нуля'}.` : `Поле «${name}»: слишком маленькое число.`, name);
  if (v > max) bad(`Поле «${name}»: слишком большое число. Проверьте, нет ли лишних нулей.`, name);
  return v;
}
export function text(v, name, { required = false, max = 200 } = {}) {
  if (v !== null && v !== undefined && typeof v !== 'string') bad(`Поле «${name}» заполнено неверно.`, name);
  const s = (v ?? '').replace(/\s+/g, ' ').trim();
  if (!s && required) bad(`Заполните поле «${name}».`, name);
  if (s.length > max) bad(`Поле «${name}»: слишком длинный текст.`, name);
  return s || null;
}
export function oneOf(v, allowed, name) {
  if (typeof v !== 'string' || !allowed.includes(v)) bad(`Выберите значение в поле «${name}».`, name);
  return v;
}
export function list(v, name, { min = 1, max = 200 } = {}) {
  if (!Array.isArray(v) || v.length < min) bad(`Добавьте хотя бы одну позицию: «${name}».`, name);
  if (v.length > max) bad(`Слишком много позиций: «${name}».`, name);
  if (v.some((x) => !x || typeof x !== 'object')) bad(`Поле «${name}» заполнено неверно.`, name);
  return v;
}
export const id = (v, name) => int(v, name, { min: 1, max: Number.MAX_SAFE_INTEGER });
export const currency = (v) => oneOf(v, ['UZS', 'USD'], 'Валюта');
export const amount = (v, cur, name, opts = {}) => int(v, name, { min: 1, max: cur === 'USD' ? MAX_USD : MAX_UZS, ...opts });
export const rate = (v) => {
  int(v, 'Курс доллара', { min: 1, max: 100_000_000 });
  if (v < 100_000) bad('Курс доллара указан неверно. Введите, сколько сумов стоит 1 доллар, например 12 650.', 'Курс доллара');
  return v;
};

const p = (n) => String(n).padStart(2, '0');
// Местное время компьютера: 2026-01-31T14:05:09
export function localIso(d = new Date()) {
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function realDate(s) {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 2000 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
export function dateTime(v) {
  if (v === null || v === undefined || v === '') return localIso();
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v) || !realDate(v)) bad('Дата и время указаны неверно.', 'Дата');
  const s = v.length === 16 ? `${v}:00` : v;
  if (s > localIso(new Date(Date.now() + 60_000))) bad('Дата операции не может быть в будущем.', 'Дата');
  return s;
}
export function day(v, name) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v) || !realDate(v)) bad(`Дата указана неверно: «${name}».`, name);
  return v;
}
export const fmtDateTime = (s) => `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)} ${s.slice(11, 16)}`;
