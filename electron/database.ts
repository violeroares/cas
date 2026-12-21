import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { migrateWorkspaces, repairWorkspaceFolderLinks } from './workspace-migration'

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
  `
  ALTER TABLE local_folders ADD COLUMN revoked_at INTEGER CHECK (revoked_at IS NULL OR (revoked_at >= 0 AND trusted_at IS NULL));
  ALTER TABLE local_folders ADD COLUMN trust_revision INTEGER NOT NULL DEFAULT 0 CHECK (trust_revision >= 0);
  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, machine TEXT NOT NULL,
    host TEXT NOT NULL, repos TEXT NOT NULL CHECK(json_valid(repos)), position INTEGER NOT NULL,
    favorite INTEGER CHECK(favorite IS NULL OR favorite >= 0)
  ) STRICT;
  CREATE TABLE workspace_folders (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, folder_id TEXT REFERENCES local_folders(id), legacy_path TEXT,
    branch TEXT, legacy_folder_id TEXT, PRIMARY KEY(workspace_id, position), UNIQUE(workspace_id, folder_id),
    CHECK((folder_id IS NULL) <> (legacy_path IS NULL))
  ) STRICT;
  CREATE TABLE workspace_selection (
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
    workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
    folder_id TEXT REFERENCES local_folders(id),
    legacy_label TEXT,
    CHECK(workspace_id IS NULL OR folder_id IS NULL)
  ) STRICT;
  INSERT INTO workspace_selection VALUES (1, NULL, NULL, NULL);
  `,
  // Migration 5 repairs pre-existing folder relationships in upgraded E3.3 profiles.
  '',
  `ALTER TABLE local_folders ADD COLUMN local_execution_at INTEGER CHECK (local_execution_at IS NULL OR (local_execution_at >= 0 AND trusted_at IS NOT NULL AND revoked_at IS NULL));`,
  // The approved single-consent flow derives execution authorization from trusted_at.
  // Upgrade development profiles that already ran migration 6 without changing folder trust.
  `ALTER TABLE local_folders DROP COLUMN local_execution_at;`,
  `
  ALTER TABLE local_folders ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));
  ALTER TABLE local_folders ADD COLUMN removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1) AND (removed = 0 OR (trusted_at IS NULL AND revoked_at IS NOT NULL AND pinned = 0)));
  `,
  `
  CREATE TABLE workspace_selected_folders (
    folder_id TEXT PRIMARY KEY REFERENCES local_folders(id),
    position INTEGER NOT NULL UNIQUE CHECK (position >= 0)
  ) STRICT;
  INSERT INTO workspace_selected_folders SELECT folder_id, 0 FROM workspace_selection WHERE folder_id IS NOT NULL;
  UPDATE workspace_selection SET folder_id = NULL;
  `,
  `
  ALTER TABLE local_folders RENAME COLUMN removed TO previously_removed;
  ALTER TABLE local_folders ADD COLUMN removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1));
  UPDATE local_folders SET removed = previously_removed;
  ALTER TABLE local_folders DROP COLUMN previously_removed;
  `,
  // E4.4.1: worktrees administered by CAS and their link to sessions. Only worktrees CAS creates are ever registered here.
  `
  CREATE TABLE IF NOT EXISTS worktrees (
    id TEXT PRIMARY KEY,
    repo_key TEXT NOT NULL,
    source_folder_id TEXT NOT NULL REFERENCES local_folders(id),
    path TEXT NOT NULL UNIQUE,
    branch TEXT NOT NULL,
    base_ref TEXT NOT NULL,
    base_commit TEXT,
    state TEXT NOT NULL CHECK (state IN ('creating', 'active', 'kept', 'missing', 'cleanup-error', 'removed')),
    detail TEXT,
    observed_branch TEXT,
    observed_at INTEGER CHECK (observed_at IS NULL OR observed_at >= 0),
    created_at INTEGER NOT NULL CHECK (created_at >= 0),
    updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS worktrees_live_branch ON worktrees(repo_key, branch) WHERE state <> 'removed';
  CREATE TABLE IF NOT EXISTS session_worktrees (
    conversation_id TEXT NOT NULL,
    folder_id TEXT NOT NULL REFERENCES local_folders(id),
    worktree_id TEXT NOT NULL REFERENCES worktrees(id),
    relative_path TEXT NOT NULL,
    position INTEGER NOT NULL CHECK (position >= 0),
    PRIMARY KEY (conversation_id, folder_id),
    UNIQUE (conversation_id, position)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS session_worktrees_worktree ON session_worktrees(worktree_id);
  `,
  // E4.4.4: the conversation a worktree is being created for (recorded with the intent, before Git runs, so an interrupted first send is adopted
  // instead of creating a second worktree) and the per-folder preference that starts new sessions in Worktree mode.
  `
  CREATE TABLE IF NOT EXISTS worktree_intents (
    worktree_id TEXT PRIMARY KEY REFERENCES worktrees(id),
    conversation_id TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS worktree_intents_conversation ON worktree_intents(conversation_id);
  CREATE TABLE IF NOT EXISTS folder_worktree_defaults (
    folder_id TEXT PRIMARY KEY REFERENCES local_folders(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
  ) STRICT;
  `,
  // Permisos 2.7: commands the user chose to always allow ("Permitir siempre") in a project. Exact command and working directory, tied to the folder identity.
  `
  CREATE TABLE IF NOT EXISTS command_permissions (
    id TEXT PRIMARY KEY,
    folder_id TEXT NOT NULL REFERENCES local_folders(id) ON DELETE CASCADE,
    identity TEXT NOT NULL,
    signature TEXT NOT NULL,
    fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
    command TEXT NOT NULL CHECK (length(command) BETWEEN 1 AND 2000),
    created_at INTEGER NOT NULL CHECK (created_at >= 0),
    UNIQUE (folder_id, identity, signature)
  ) STRICT;
  `,
  // Permisos 2.8: the working directory of a saved command, to show it. Added by code (ALTER has no IF NOT EXISTS); older rows keep it unknown.
  '',
  // E4.4.7: what a session works on (its branch and commit), apart from the worktree directory assigned to it at a given moment. The columns of
  // `worktrees` are added by code.
  `
  DROP INDEX IF EXISTS worktrees_live_branch;
  CREATE UNIQUE INDEX worktrees_live_branch ON worktrees (repo_key, branch) WHERE state IN ('creating', 'active');
  CREATE TABLE IF NOT EXISTS session_checkouts (
    conversation_id TEXT PRIMARY KEY,
    branch TEXT NOT NULL,
    base_ref TEXT NOT NULL,
    base_commit TEXT,
    head TEXT,
    detached INTEGER NOT NULL DEFAULT 0 CHECK (detached IN (0, 1)),
    saved_ref TEXT,
    pending INTEGER NOT NULL DEFAULT 0 CHECK (pending IN (0, 1)),
    paths TEXT NOT NULL DEFAULT '[]',
    notice TEXT
  ) STRICT;
  `,
  // The directory CAS creates for a Code session that starts without a folder («Sin carpeta»).
  `
  CREATE TABLE IF NOT EXISTS session_folders (
    conversation_id TEXT PRIMARY KEY,
    folder_id TEXT NOT NULL UNIQUE REFERENCES local_folders(id),
    created_at INTEGER NOT NULL CHECK (created_at >= 0)
  ) STRICT;
  `,
  // The identity of that directory when CAS created it (device, file id and creation time), checked every time it is used or deleted.
  // Rows from before this column have none: it is recorded the first time they are verified. Added by code (ALTER has no IF NOT EXISTS).
  `SELECT 1;`,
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
        if (index === 3) migrateWorkspaces(db)
        if (index === 4) repairWorkspaceFolderLinks(db)
        if (index === 13 && !db.prepare('PRAGMA table_info(command_permissions)').all().some(column => column.name === 'cwd')) db.exec('ALTER TABLE command_permissions ADD COLUMN cwd TEXT')
        if (index === 14 && !db.prepare('PRAGMA table_info(worktrees)').all().some(column => column.name === 'owner')) {
          // The assignment: who holds the directory, how many times it was handed out and why it is not to be reused.
          db.exec(`ALTER TABLE worktrees ADD COLUMN owner TEXT; ALTER TABLE worktrees ADD COLUMN generation INTEGER NOT NULL DEFAULT 0; ALTER TABLE worktrees ADD COLUMN retained TEXT;
            UPDATE worktrees SET owner = COALESCE((SELECT conversation_id FROM session_worktrees WHERE worktree_id = worktrees.id LIMIT 1), (SELECT conversation_id FROM worktree_intents WHERE worktree_id = worktrees.id)), generation = 1;
            INSERT OR IGNORE INTO session_checkouts (conversation_id, branch, base_ref, base_commit) SELECT s.conversation_id, w.branch, w.base_ref, w.base_commit FROM session_worktrees s JOIN worktrees w ON w.id = s.worktree_id GROUP BY s.conversation_id;`)
        }
        if (index === 16 && !db.prepare('PRAGMA table_info(session_folders)').all().some(column => column.name === 'identity')) db.exec('ALTER TABLE session_folders ADD COLUMN identity TEXT')
        db.exec('PRAGMA user_version = ' + (index + 1))
      })
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
