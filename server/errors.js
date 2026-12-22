// Ошибка, текст которой можно показать пользователю как есть.
export class UserError extends Error {
  constructor(message, { status = 400, code = 'invalid', field = null } = {}) {
    super(message);
    this.name = 'UserError';
    this.status = status;
    this.code = code;
    this.field = field;
  }
}
export const notFound = (what) =>
  new UserError(`${what}. Возможно, запись уже удалена.`, { status: 404, code: 'not_found' });
