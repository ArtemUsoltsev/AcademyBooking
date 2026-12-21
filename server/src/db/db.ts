// Тонка обгортка над node:sqlite: запити з іменованими параметрами, транзакції, JSON-поля.
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export type Params = Record<string, SQLInputValue | boolean | undefined>;
export type Row = Record<string, any>;

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

export class Db {
  readonly raw: DatabaseSync;
  private depth = 0;

  constructor(path: string) {
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.raw.exec(schema);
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
