import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'

const migrations = [
  `
  CREATE TABLE imports (
    source TEXT PRIMARY KEY,
    imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) STRICT;
  CREATE TABLE providers (
    id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
  ) STRICT;
  CREATE TABLE endpoints (
    provider_id TEXT PRIMARY KEY REFERENCES providers(id),
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('ollama', 'lm-studio', 'compatible'))
  ) STRICT;
  CREATE TABLE model_refs (
    provider_id TEXT NOT NULL REFERENCES providers(id),
    model_id TEXT NOT NULL,
    enabled INTEGER CHECK (enabled IN (0, 1)),
    effort TEXT,
    PRIMARY KEY (provider_id, model_id)
  ) STRICT;
  CREATE TABLE local_models (
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    payload TEXT NOT NULL CHECK (json_valid(payload)),
    PRIMARY KEY (provider_id, model_id),
    FOREIGN KEY (provider_id, model_id) REFERENCES model_refs(provider_id, model_id)
  ) STRICT;
  CREATE TABLE added_providers (
    provider_id TEXT PRIMARY KEY REFERENCES providers(id),
    added INTEGER NOT NULL CHECK (added IN (0, 1))
  ) STRICT;
  CREATE TABLE preferences (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL CHECK (json_valid(value)),
    live INTEGER NOT NULL CHECK (live IN (0, 1))
  ) STRICT;
  CREATE TABLE default_model (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    provider_id TEXT,
    model_id TEXT,
    effort TEXT NOT NULL,
    CHECK ((provider_id IS NULL) = (model_id IS NULL)),
    FOREIGN KEY (provider_id, model_id) REFERENCES model_refs(provider_id, model_id)
  ) STRICT;
  CREATE TABLE window_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    x INTEGER,
    y INTEGER,
    width INTEGER NOT NULL CHECK (width > 0),
    height INTEGER NOT NULL CHECK (height > 0),
    maximized INTEGER NOT NULL CHECK (maximized IN (0, 1))
  ) STRICT;
  `,
  `
  CREATE TABLE chat_sessions (
    conversation_id TEXT PRIMARY KEY,
    filename TEXT NOT NULL UNIQUE
  ) STRICT;
  `,
  `
  CREATE TABLE local_folders (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    file_identity TEXT NOT NULL,
    trusted_at INTEGER CHECK (trusted_at IS NULL OR trusted_at >= 0),
    UNIQUE (path, file_identity)
  ) STRICT;
  `,
]

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function openDatabase(profile: string) {
  const db = new DatabaseSync(path.join(profile, 'cas.sqlite'))
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON;')
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
    if (version > migrations.length) throw new Error('Unsupported database version')
    for (let index = version; index < migrations.length; index++) {
      transaction(db, () => {
        db.exec(migrations[index])
        db.exec('PRAGMA user_version = ' + (index + 1))
      })
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
