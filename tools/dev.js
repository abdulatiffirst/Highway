// Запуск для разработки: отдельный порт и отдельные данные, рабочая база не затрагивается.
import os from 'node:os';
import path from 'node:path';
process.env.HIGHWAY_DATA ??= path.join(os.tmpdir(), 'highway-dev');
process.env.HIGHWAY_PORT ??= '38500';
await import('../server/main.js');
