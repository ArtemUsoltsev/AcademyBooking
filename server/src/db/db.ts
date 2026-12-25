// Тонка обгортка над node:sqlite: запити з іменованими параметрами, транзакції, JSON-поля.
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export type Params = Record<string, SQLInputValue | boolean | undefined>;
export type Row = Record<string, any>;

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

/** Номер схеми бази (PRAGMA user_version). Збільшувати з кожним новим стовпцем чи таблицею. */
export const SCHEMA_VERSION = 4;

export const EVENT_FORMATS = ['Тренінг', 'Нарада', 'Стратегічна сесія', 'Конференція', 'Воркшоп', 'Лекція', 'Співбесіди', 'Нетворкінг', 'Інше'];

export class Db {
  readonly raw: DatabaseSync;
  private depth = 0;

  constructor(path: string) {
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.raw.exec(schema);
    this.migrate();
    // базу, яку вже відкривала новіша версія, старий код зазвичай читає (стовпці лише додаються), але про це варто знати
    const was = (this.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (was > SCHEMA_VERSION) console.warn(`База новіша за код: схема ${was}, код знає ${SCHEMA_VERSION}`);
    else if (was < SCHEMA_VERSION) this.raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    // LIKE і lower() у SQLite зводять регістр лише для латиниці; для пошуку кирилицею — своя функція
    this.raw.function('ulower', { deterministic: true }, (s) => (s == null ? null : String(s).toLowerCase()));
  }

  /** Нові стовпці для баз, створених старішою схемою (CREATE TABLE IF NOT EXISTS їх не додає). */
  private migrate() {
    const add: [string, string, string][] = [
      ['service_items', 'meal_kind', "TEXT CHECK (meal_kind IN ('coffee','lunch'))"],
      ['service_items', 'duration_min', 'INTEGER'],
      ['service_items', 'pack_label', 'TEXT'],
      ['service_items', 'suggest_with_json', 'TEXT'],
      ['companies', 'segment', "TEXT CHECK (segment IN ('key','other'))"],
      ['bookings', 'room_keep', 'INTEGER NOT NULL DEFAULT 0'],
      ['service_requests', 'channel', "TEXT CHECK (channel IN ('service','supplier'))"],
      ['service_requests', 'supplier_id', 'TEXT'],
      ['service_requests', 'ordered_at', 'TEXT'],
      ['sessions', 'link_id', 'TEXT'],
      ['service_requests', 'cancelled_by_hand', 'INTEGER NOT NULL DEFAULT 0'],
      ['bookings', 'request_key', 'TEXT'],
      ['bookings', 'version', 'INTEGER NOT NULL DEFAULT 1'],
      ['bookings', 'series_id', 'TEXT'],
      ['bookings', 'outcome_note', 'TEXT'],
      ['bookings', 'outcome_by', 'TEXT'],
      ['bookings', 'outcome_at', 'TEXT'],
      ['bookings', 'change_reminded_at', 'TEXT'],
      ['service_requests', 'done_escalated_at', 'TEXT'],
      ['bookings', 'question', 'TEXT'],
      ['bookings', 'question_by', 'TEXT'],
      ['bookings', 'question_at', 'TEXT'],
      ['bookings', 'answer', 'TEXT'],
      ['bookings', 'answered_at', 'TEXT'],
      ['bookings', 'ready_checked_at', 'TEXT'],
      ['change_requests', 'base_slots_json', 'TEXT'],
    ];
    for (const [t, c, def] of add) {
      const cols = this.raw.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[];
      if (cols.some((x) => x.name === c)) continue;
      this.raw.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
      // правило «не позначено виконаним» — для нових заходів: про всю минулу історію адміністратора не засипаємо
      if (c === 'done_escalated_at') this.raw.exec(`UPDATE service_requests SET done_escalated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE status IN ('sent','accepted','problem') AND booking_id IN (SELECT id FROM bookings WHERE status = 'completed')`);
    }
    // Версія заявки росте сама з кожною зміною змісту чи статусу: усі вони пишуть updated_at.
    // Службові позначки (нагадування, «потребує перевірки») його не чіпають, тож форму не застарюють.
    this.raw.exec(`CREATE TRIGGER IF NOT EXISTS bookings_version AFTER UPDATE OF updated_at ON bookings
      BEGIN UPDATE bookings SET version = OLD.version + 1 WHERE id = NEW.id; END`);
    // індекс — після стовпця: у старій базі його щойно додано
    this.raw.exec('CREATE UNIQUE INDEX IF NOT EXISTS bookings_request_key ON bookings(created_by, request_key) WHERE request_key IS NOT NULL');
    // зал у слоті став необов'язковим (заявка «зал призначить адміністратор»): SQLite змінює NOT NULL лише перебудовою таблиці
    const slotCols = this.raw.prepare('PRAGMA table_info(booking_slots)').all() as { name: string; notnull: number }[];
    if (slotCols.find((x) => x.name === 'room_id')?.notnull) {
      this.raw.exec(`PRAGMA foreign_keys = OFF; BEGIN;
        CREATE TABLE booking_slots_new (
          id TEXT PRIMARY KEY, booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, room_id TEXT REFERENCES rooms(id),
          start_at TEXT NOT NULL, end_at TEXT NOT NULL, buffer_before_min INTEGER NOT NULL, buffer_after_min INTEGER NOT NULL,
          blocked_from TEXT NOT NULL, blocked_to TEXT NOT NULL, participants INTEGER, CHECK (end_at > start_at));
        INSERT INTO booking_slots_new SELECT id, booking_id, room_id, start_at, end_at, buffer_before_min, buffer_after_min, blocked_from, blocked_to, participants FROM booking_slots;
        DROP TABLE booking_slots;
        ALTER TABLE booking_slots_new RENAME TO booking_slots;
        CREATE INDEX IF NOT EXISTS slots_room_time ON booking_slots(room_id, blocked_from, blocked_to);
        CREATE INDEX IF NOT EXISTS slots_booking ON booking_slots(booking_id);
        COMMIT; PRAGMA foreign_keys = ON;`);
    }
    for (const [c, def] of [['outcome', "TEXT CHECK (outcome IN ('held','not_held'))"], ['actual_start_at', 'TEXT'], ['actual_end_at', 'TEXT']])
      if (!(this.raw.prepare('PRAGMA table_info(booking_slots)').all() as { name: string }[]).some((x) => x.name === c)) this.raw.exec(`ALTER TABLE booking_slots ADD COLUMN ${c} ${def}`);
    this.seedFormats();
  }

  /** Довідник форматів заходу раніше був у коді: порожній заповнюємо тими самими назвами. */
  seedFormats() {
    if (!(this.raw.prepare('SELECT COUNT(*) AS n FROM event_formats').get() as { n: number }).n)
      EVENT_FORMATS.forEach((name, i) => this.raw.prepare('INSERT INTO event_formats(id, name, sort_order) VALUES (?, ?, ?)').run(`ef-${i + 1}`, name, i + 1));
  }

  private bind(p?: Params): Record<string, SQLInputValue> {
    const out: Record<string, SQLInputValue> = {};
    if (!p) return out;
    for (const [k, v] of Object.entries(p)) {
      out[k] = v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v;
    }
    return out;
  }

  /** Підготовлені запити кешуються; зайві параметри дозволені (спільний набір для кількох запитів). */
  private cache = new Map<string, StatementSync>();
  private stmt(sql: string) {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      s.setAllowUnknownNamedParameters(true);
      if (this.cache.size > 500) this.cache.clear();
      this.cache.set(sql, s);
    }
    return s;
  }

  all<T = Row>(sql: string, p?: Params): T[] {
    return this.stmt(sql).all(this.bind(p)) as T[];
  }
  get<T = Row>(sql: string, p?: Params): T | undefined {
    return this.stmt(sql).get(this.bind(p)) as T | undefined;
  }
  run(sql: string, p?: Params) {
    return this.stmt(sql).run(this.bind(p));
  }
  /** INSERT за об'єктом: ключі — назви колонок. */
  insert(table: string, row: Params) {
    const keys = Object.keys(row);
    this.run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((k) => '$' + k).join(',')})`, row);
  }
  /** UPDATE за id: змінює лише передані колонки. */
  update(table: string, id: string, patch: Params, idCol = 'id') {
    const keys = Object.keys(patch);
    if (!keys.length) return;
    this.run(`UPDATE ${table} SET ${keys.map((k) => `${k}=$${k}`).join(',')} WHERE ${idCol}=$__id`, { ...patch, __id: id });
  }

  /** Транзакція; вкладені виклики приєднуються до зовнішньої. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }

  close() {
    this.cache.clear();
    this.raw.close();
  }
}

export const newId = () => randomUUID();
export const json = (v: unknown) => JSON.stringify(v ?? null);
export function parse<T>(s: string | null | undefined, fallback: T): T {
  if (s == null || s === '') return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
