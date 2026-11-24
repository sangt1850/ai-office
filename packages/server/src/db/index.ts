import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from '../config.js';

export interface Db {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}

export interface Statement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
}

type SupportedValue = string | number | bigint | null | Uint8Array;

let _db: Db | undefined;

export function getDb(): Db {
  if (_db) return _db;

  const dbPath = path.join(getDataDir(), 'db.sqlite');
  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA journal_mode=WAL');
  raw.exec('PRAGMA foreign_keys=OFF');

  const db: Db = {
    exec: (sql: string) => raw.exec(sql),
    prepare: (sql: string) => {
      const stmt = raw.prepare(sql);
      return {
        run: (...params: unknown[]) => {
          const result = stmt.run(...params as SupportedValue[]);
          return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid };
        },
        get: (...params: unknown[]) => stmt.get(...params as SupportedValue[]) as Record<string, unknown> | undefined,
        all: (...params: unknown[]) => stmt.all(...params as SupportedValue[]) as Record<string, unknown>[],
      };
    },
    close: () => { raw.close(); _db = undefined; },
  };

  _db = db;
  runMigrations(db);
  return db;
}

function runMigrations(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  const migrationsDir = path.join(import.meta.dirname, 'migrations');
  if (!fs.existsSync(migrationsDir)) return;

  const files = fs.readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const existing = db.prepare('SELECT 1 FROM _migrations WHERE name = ?').get(file);
    if (existing) continue;

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
    db.exec(sql);
    db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
  }
}

export function closeDb(): void {
  _db?.close();
}
