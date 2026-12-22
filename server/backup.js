// Резервные копии и восстановление. Рабочий файл базы никогда не перезаписывается «поверх»:
// новая база готовится рядом, проверяется и только потом подменяется переименованием.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { APPLICATION_ID, Database, MIGRATIONS } from './db.js';
import { UserError } from './errors.js';
import { localIso } from './validate.js';

export const KEEP_DAYS = 7;
const KINDS = ['auto', 'before', 'manual', 'safety', 'update'];
const NAME = new RegExp(`^highway_(${KINDS.join('|')})_(\\d{4}-\\d\\d-\\d\\d)_(\\d\\d)-(\\d\\d)-(\\d\\d)(?:_\\d+)?\\.db$`);
const TABLES = ['settings', 'counters', 'brands', 'specs', 'products', 'customers', 'suppliers', 'operations', 'op_lines', 'stock_moves', 'money_entries', 'debt_entries'];
const rm = (f) => { for (const x of [f, `${f}-wal`, `${f}-shm`, `${f}-journal`]) fs.rmSync(x, { force: true }); };
function fsync(file) { const h = fs.openSync(file, 'r+'); try { fs.fsyncSync(h); } finally { fs.closeSync(h); } }

// Проверка, что файл — целая база Highway. Возвращает краткие сведения о ней.
export function inspect(file) {
  let db;
  try {
    db = new DatabaseSync(file, { timeout: 2000 });
    const one = (sql) => Object.values(db.prepare(sql).get())[0];
    if (one('PRAGMA application_id') !== APPLICATION_ID) throw new UserError('Это не резервная копия Highway. Выберите другой файл.', { code: 'bad_backup' });
    if (one('PRAGMA user_version') > MIGRATIONS.length) throw new UserError('Копия сделана в более новой версии Highway. Сначала обновите программу.', { code: 'bad_backup' });
    if (one('PRAGMA integrity_check') !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('integrity');
    const schema = db.prepare('SELECT type, name FROM sqlite_schema').all();
    if (schema.some((s) => !['table', 'index'].includes(s.type)) || TABLES.some((t) => !schema.some((s) => s.name === t))) throw new Error('schema');
    return {
      operations: one('SELECT count(*) FROM operations WHERE deleted_at IS NULL'), products: one('SELECT count(*) FROM products WHERE deleted_at IS NULL'),
      lastOperationAt: one('SELECT max(occurred_at) FROM operations WHERE deleted_at IS NULL'), createdAt: db.prepare("SELECT value FROM settings WHERE key='backup_at'").get()?.value ?? null,
    };
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError('Файл копии повреждён или это не копия Highway. Выберите другую копию.', { code: 'bad_backup' });
  } finally { db?.close(); }
}

export class Store {
  constructor(dataDir, log = () => {}) {
    this.dir = dataDir;
    this.log = log;
    this.file = path.join(dataDir, 'highway.db');
    this.backups = path.join(dataDir, 'backups');
    this.upload = path.join(dataDir, 'upload.db');
    this.db = null;
    this.damaged = false;
    fs.mkdirSync(this.backups, { recursive: true });
  }

  open() {
    const old = `${this.file}.old`, next = `${this.file}.new`;
    // Восстановление прервалось (выключили свет): возвращаем прежнюю базу.
    if (!fs.existsSync(this.file) && fs.existsSync(old)) { fs.renameSync(old, this.file); this.log('Прерванное восстановление отменено, прежняя база возвращена'); }
    rm(next);
    for (const f of fs.readdirSync(this.backups)) if (f.includes('.tmp')) fs.rmSync(path.join(this.backups, f), { force: true });
    if (fs.existsSync(this.file)) {
      try {
        const probe = new DatabaseSync(this.file, { timeout: 5000 });
        try { if (probe.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('quick_check'); } finally { probe.close(); }
      } catch (e) {
        if (e.errcode === 5) throw e; // база занята другим процессом — это не повреждение
        this.damaged = true;
        this.log(`База данных повреждена: ${e.message}`);
        return;
      }
    }
    this.db = new Database(this.file, { beforeMigrate: (db) => this.create('update', db) });
    this.damaged = false;
    rm(old);
  }
  close() { this.db?.close(); this.db = null; }

  create(kind, db = this.db) {
    const at = localIso();
    const base = `highway_${kind}_${at.replace('T', '_').replaceAll(':', '-')}`;
    let name = `${base}.db`;
    for (let i = 2; fs.existsSync(path.join(this.backups, name)); i++) name = `${base}_${i}.db`;
    const file = path.join(this.backups, name), tmp = `${file}.tmp`;
    try {
      db.raw.prepare('VACUUM INTO ?').run(tmp);
      const copy = new DatabaseSync(tmp);
      try { copy.prepare("INSERT INTO settings(key,value) VALUES('backup_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(at); } finally { copy.close(); }
      fsync(tmp);
      fs.renameSync(tmp, file);
    } catch (e) {
      rm(tmp);
      this.log(`Не удалось создать копию: ${e.message}`);
      throw new UserError('Не удалось создать резервную копию, поэтому действие не выполнено. Проверьте, есть ли свободное место на диске.', { status: 500, code: 'backup_failed' });
    }
    return this.describe(name);
  }
  describe(name) {
    const m = NAME.exec(name);
    return m && { name, kind: m[1], createdAt: `${m[2]}T${m[3]}:${m[4]}:${m[5]}`, size: fs.statSync(path.join(this.backups, name)).size };
  }
  list() {
    return fs.readdirSync(this.backups).filter((n) => NAME.test(n)).map((n) => this.describe(n)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
  }
  pathOf(name) {
    if (typeof name !== 'string' || !NAME.test(name) || !fs.existsSync(path.join(this.backups, name))) throw new UserError('Копия не найдена. Возможно, она уже удалена по сроку хранения.', { status: 404 });
    return path.join(this.backups, name);
  }
  prune(today = new Date()) {
    const d = new Date(today); d.setDate(d.getDate() - (KEEP_DAYS - 1));
    const first = localIso(d).slice(0, 10);
    const all = this.list();
    const newest = all.find((b) => b.kind === 'auto')?.name; // последнюю ежедневную копию не удаляем никогда
    for (const b of all) if (b.createdAt.slice(0, 10) < first && b.name !== newest) fs.rmSync(path.join(this.backups, b.name), { force: true });
  }
  daily() {
    if (!this.db) return;
    const today = localIso().slice(0, 10);
    if (!this.list().some((b) => b.kind === 'auto' && b.createdAt.slice(0, 10) === today)) { this.create('auto'); this.log('Ежедневная копия создана'); }
    this.prune();
  }

  restore(source) {
    const from = source === 'upload' ? this.upload : this.pathOf(source);
    if (!fs.existsSync(from)) throw new UserError('Файл копии не найден. Выберите его ещё раз.');
    const next = `${this.file}.new`, old = `${this.file}.old`;
    rm(next);
    try {
      fs.copyFileSync(from, next);
      inspect(next);
      fsync(next);
    } catch (e) { rm(next); throw e; }

    let safety = null;
    if (this.db) {
      safety = this.create('safety').name;
      this.db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      this.close();
    } else if (fs.existsSync(this.file)) {
      // Текущая база повреждена — сохраняем её как есть, отдельно.
      for (const s of ['', '-wal']) if (fs.existsSync(this.file + s)) fs.copyFileSync(this.file + s, path.join(this.dir, `damaged_${localIso().replaceAll(':', '-')}.db${s}`));
    }
    const wasDamaged = this.damaged;
    let swapped = false;
    try {
      rm(old);
      if (fs.existsSync(this.file)) fs.renameSync(this.file, old);
      for (const s of ['-wal', '-shm']) fs.rmSync(this.file + s, { force: true });
      fs.renameSync(next, this.file);
      swapped = true;
      this.db = new Database(this.file, { beforeMigrate: () => {} });
      this.db.run("DELETE FROM settings WHERE key='backup_at'");
      this.damaged = false;
      rm(old);
      fs.rmSync(this.upload, { force: true });
      return { safety };
    } catch (e) {
      this.log(`Восстановление не удалось: ${e.stack}`);
      this.close();
      if (fs.existsSync(old)) {
        if (swapped) rm(this.file);
        if (!fs.existsSync(this.file)) fs.renameSync(old, this.file);
      }
      rm(next);
      if (wasDamaged) this.damaged = true;
      else this.db = new Database(this.file);
      throw new UserError('Восстановить данные не получилось. Ваши текущие данные не изменились.', { status: 500, code: 'restore_failed' });
    }
  }

  async exportTo(root) {
    const drives = await listDrives();
    const drive = drives.find((d) => d.root === root);
    if (!drive) throw new UserError('Диск не найден. Проверьте, что флешка вставлена, и нажмите «Обновить список».');
    const b = this.create('manual');
    return this.copyOut(b, path.join(drive.root, 'Highway копии'));
  }
  copyOut(b, dir) {
    const src = this.pathOf(b.name), dst = path.join(dir, b.name);
    const hash = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(src, dst);
      fsync(dst);
      if (hash(src) !== hash(dst)) throw new Error('Копия не совпала с оригиналом');
    } catch (e) {
      this.log(`Экспорт: ${e.message}`);
      try { fs.rmSync(dst, { force: true }); } catch { /* диск могли вынуть */ }
      throw new UserError('Не удалось записать копию на диск. Проверьте, что флешка вставлена, на ней есть место и она не защищена от записи.', { status: 500 });
    }
    return { file: dst, ...b };
  }
}

export function listDrives() {
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // Последняя строка «OK» отличает «дисков нет» от «не удалось узнать».
  const script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; foreach ($d in [IO.DriveInfo]::GetDrives()) { $t=[int]$d.DriveType; if (($t -eq 2 -or $t -eq 3) -and $d.IsReady -and $d.Name -ne ($env:SystemDrive + '\\')) { $d.Name.Substring(0,2) + '|' + $t + '|' + $d.AvailableFreeSpace + '|' + $d.VolumeLabel } }; 'OK'";
  return new Promise((resolve, reject) => {
    execFile(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20000, encoding: 'utf8' }, (err, out) => {
      const lines = String(out || '').split(/\r?\n/).filter(Boolean);
      if (err || lines.pop() !== 'OK') return reject(new UserError('Не удалось получить список дисков. Нажмите «Обновить список» или воспользуйтесь кнопкой «Скачать» рядом с копией.', { status: 500 }));
      resolve(lines.map((l) => {
        const [letter, type, free, ...label] = l.split('|');
        return { root: `${letter}\\`, letter, removable: type === '2', free: Number(free), label: label.join('|') };
      }));
    });
  });
}
