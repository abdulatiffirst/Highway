# Highway

Офлайн-программа учёта товаров, продаж и денег для магазина автотоваров. Windows 10/11 x64.

- Установщик: `dist/Highway-Setup.exe`, инструкция для владельца: `docs/Инструкция.html`
- Правила учёта и принятые решения: `docs/ПРАВИЛА.md`

## Устройство

| Часть | Где |
|---|---|
| Интерфейс (без сборки, обычный JavaScript) | `web/` |
| HTTP и проверка доступа (только 127.0.0.1:38417) | `server/http.js` |
| Операции: продажи, возвраты, закупки, деньги, долги | `server/operations.js` |
| Склад и средневзвешенная себестоимость | `server/stock.js` |
| Округление и валюты | `server/money.js` |
| Отчёты | `server/reports.js` |
| Схема базы и миграции | `server/db.js` |
| Копии и восстановление | `server/backup.js` |
| Служба, ярлык, установщик | `windows/` |

Внешних библиотек нет: используется встроенный в Node.js SQLite. Данные: `C:\ProgramData\Highway`.

## Разработка

    npm test                                  # тесты
    node tools/dev.js                         # http://127.0.0.1:38500, отдельные данные
    powershell -ExecutionPolicy Bypass -File windows/build.ps1   # dist/Highway-Setup.exe

Новая версия: поднимите `version` в `package.json`. Изменения схемы — только новой строкой в конце `MIGRATIONS`; перед миграцией база копируется автоматически.
