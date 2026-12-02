import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

type Value = string | number | null;

/**
 * The parts of the D1 API the Worker uses, over node:sqlite, with the real migrations.
 * Like D1: statements only run asynchronously, batch is one transaction rolled back on the
 * first error, foreign keys are on, and recursive_triggers stays off.
 */
export class FakeD1 {
  readonly sqlite = new DatabaseSync(':memory:');
  /** Called before each batch; a test can let another writer in at that exact moment. */
  beforeBatch: ((isWrite: boolean) => Promise<void>) | null = null;
  statements = 0;

  constructor() {
    this.sqlite.exec('PRAGMA foreign_keys = ON');
    const dir = new URL('../../migrations/', import.meta.url);
    for (const file of readdirSync(dir).sort()) this.sqlite.exec(readFileSync(new URL(file, dir), 'utf8'));
  }

  prepare(sql: string) { return new Statement(this, sql, []); }

  async batch(list: Statement[]) {
    const isWrite = list.some((s) => !/^\s*SELECT/i.test(s.sql));
    await this.beforeBatch?.(isWrite);
    await Promise.resolve();
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const out = list.map((s) => s.execute());
      this.sqlite.exec('COMMIT');
      return out;
    } catch (e) {
      this.sqlite.exec('ROLLBACK');
      throw new Error(`D1_ERROR: ${(e as Error).message}`);
    }
  }
}

class Statement {
  constructor(private readonly db: FakeD1, readonly sql: string, private readonly args: Value[]) {}

  bind(...args: unknown[]) {
    for (const a of args) if (a !== null && typeof a !== 'string' && typeof a !== 'number') throw new Error('D1_TYPE_ERROR');
    return new Statement(this.db, this.sql, args as Value[]);
  }
  execute() {
    this.db.statements++;
    const s = this.db.sqlite.prepare(this.sql);
    return { success: true, results: s.all(...this.args).map((r) => ({ ...r })), meta: {} };
  }
  async run() { await Promise.resolve(); return this.execute(); }
  async all() { await Promise.resolve(); return this.execute(); }
  async first() { await Promise.resolve(); return this.execute().results[0] ?? null; }
}
