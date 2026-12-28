import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

type SqlParam = string | number | null | Uint8Array;

function normalizeParams(params: unknown[]): SqlParam[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p as SqlParam;
  });
}

class MemoryPreparedStatement {
  private readonly db: DatabaseSync;
  private readonly sql: string;
  private readonly params: SqlParam[];

  constructor(db: DatabaseSync, sql: string, params: SqlParam[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): MemoryPreparedStatement {
    return new MemoryPreparedStatement(this.db, this.sql, normalizeParams(values));
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) return (row[colName] ?? null) as T | null;
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean; meta: Record<string, unknown> }> {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.params) as T[];
    return {
      results: rows,
      success: true,
      meta: { changes: 0, last_row_id: 0 },
    };
  }

  async run(): Promise<{ results: unknown[]; success: boolean; meta: { changes: number; last_row_id: number } }> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.params);
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
      },
    };
  }

  _executeSync() {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.params);
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
      },
    };
  }
}

export function createMemoryD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  const migrationsDir = join(import.meta.dirname, '../migrations');
  const migrationFiles = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    const migrationSql = readFileSync(join(migrationsDir, file), 'utf8');
    db.exec(migrationSql);
  }

  const adapter = {
    prepare(sql: string) {
      return new MemoryPreparedStatement(db, sql);
    },
    async batch(statements: MemoryPreparedStatement[]) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = statements.map((s) => s._executeSync());
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    async exec(sql: string) {
      db.exec(sql);
      return { count: 1, duration: 0 };
    },
    async dump() {
      throw new Error('dump not implemented in memory adapter');
    },
  };

  return adapter as unknown as D1Database;
}
