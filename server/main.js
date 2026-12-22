import fs from 'node:fs';
import path from 'node:path';
import { Store } from './backup.js';
import { createServer, VERSION } from './http.js';
import { localIso } from './validate.js';

const dataDir = process.env.HIGHWAY_DATA || path.join(process.env.ProgramData || 'C:\\ProgramData', 'Highway');
const port = Number(process.env.HIGHWAY_PORT || 38417);
fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
const logFile = path.join(dataDir, 'logs', 'highway.log');
function log(msg) {
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 1_000_000) fs.renameSync(logFile, `${logFile}.1`);
    fs.appendFileSync(logFile, `${localIso()} ${msg}\n`);
  } catch { /* журнал не должен мешать работе */ }
}

const store = new Store(dataDir, log);
const server = createServer(store, { log });
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  try { store.close(); } catch (e) { log(e.stack); }
  log('Служба остановлена');
  process.exit(code);
}
const daily = () => { try { store.daily(); } catch (e) { log(`Ежедневная копия: ${e.message}`); } };

server.on('error', (e) => { log(`Не удалось запустить службу: ${e.message}`); process.exit(e.code === 'EADDRINUSE' ? 3 : 1); });
// Сначала занимаем порт: так с базой никогда не работают два экземпляра сразу.
server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
  try { store.open(); } catch (e) { log(`Не удалось открыть базу: ${e.stack}`); process.exit(1); }
  log(`Highway ${VERSION} запущен, порт ${port}`);
  daily();
  setInterval(daily, 5 * 60_000);
});
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
process.on('uncaughtException', (e) => { log(`Сбой: ${e.stack}`); stop(1); });
process.on('unhandledRejection', (e) => { log(`Сбой: ${e?.stack || e}`); stop(1); });
// Обёртка службы держит stdin открытым; если она завершилась — корректно закрываемся.
if (process.env.HIGHWAY_SUPERVISED === '1') { process.stdin.resume(); process.stdin.on('end', () => stop()); process.stdin.on('error', () => stop()); }
