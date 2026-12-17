import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { record } from '../src/persistence-contract'
import path from 'node:path'
import { identifyFolderForMigration } from './folder-identity'

/** Recover a relationship only when a pre-existing registered identity is unambiguous and still matches. */
function recoverFolderId(db: DatabaseSync, legacyPath: string, preferredId?: string): string | undefined {
  let current: ReturnType<typeof identifyFolderForMigration>
  try {
    current = identifyFolderForMigration(legacyPath)
  } catch {
    // A missing, inaccessible or replaced directory remains unresolved. No trust is written.
    return undefined
  }
  const normalized = path.normalize(legacyPath)
  const samePath = process.platform === 'win32' ? normalized.toLowerCase() === current.path.toLowerCase() : normalized === current.path
  // A legacy alias may have been redirected. Never infer a relationship through an alias.
  if (!samePath) return
  const comparison = process.platform === 'win32' ? 'path = ? COLLATE NOCASE' : 'path = ?'
  const candidates = db.prepare(`SELECT id, path, file_identity, trusted_at, revoked_at FROM local_folders WHERE ${comparison}`).all(current.path)
  if (candidates.length !== 1) return
  const row = candidates[0]
  if (row.path !== current.path || row.file_identity !== current.identity || (row.trusted_at === null && row.revoked_at === null) ||
      (preferredId !== undefined && row.id !== preferredId)) return
  return String(row.id)
}

/** Runs within migration 4's transaction. Unresolved paths remain display-only metadata. */
export function migrateWorkspaces(db: DatabaseSync) {
  const read = (key: string): unknown => {
    const row = db.prepare('SELECT value FROM preferences WHERE key = ?').get(key)
    return row ? JSON.parse(String(row.value)) : undefined
  }
  const envs = read('pref.envs'), pins = read('pref.envPins')
  const names = new Map<string, string>()
  const lookup = db.prepare('SELECT id FROM local_folders WHERE id = ? AND path = ?')
  const insert = db.prepare('INSERT INTO workspaces VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  const link = db.prepare('INSERT INTO workspace_folders (workspace_id, position, folder_id, legacy_path, branch, legacy_folder_id) VALUES (?, ?, ?, ?, ?, ?)')
  for (const [position, raw] of (Array.isArray(envs) ? envs : []).entries()) {
    const env = record(raw)
    if (typeof env.name !== 'string' || !env.name || names.has(env.name)) continue
    const id = randomUUID()
    names.set(env.name, id)
    const favorite = Array.isArray(pins) ? pins.indexOf(env.name) : -1
    insert.run(id, env.name, String(env.kind ?? 'Local'), String(env.machine ?? 'Esta computadora'), String(env.host ?? ''),
      JSON.stringify(Array.isArray(env.repos) ? env.repos.filter(r => typeof r === 'string') : []), position, favorite < 0 ? null : favorite)
    const paths = Array.isArray(env.folders) ? [...new Set(env.folders.filter(p => typeof p === 'string'))] : []
    const ids = record(env.folderIds), branches = record(env.worktrees)
    const linkedIds = new Set<string>()
    for (const [index, path] of paths.entries()) {
      const preferredId = typeof ids[path] === 'string' ? String(ids[path]) : undefined
      const explicit = preferredId ? lookup.get(preferredId, path) : undefined
      const resolved = explicit ? String(explicit.id) : recoverFolderId(db, path, preferredId)
      const folderId = resolved && !linkedIds.has(resolved) ? resolved : undefined
      if (folderId) linkedIds.add(folderId)
      link.run(id, index, folderId ?? null, folderId ? null : path, typeof branches[path] === 'string' ? String(branches[path]) : null, folderId ? null : preferredId ?? null)
    }
  }
  const selectedName = read('default.env'), selectedFolder = read('default.folderId'), selectedPath = read('default.folder')
  const selectedId = typeof selectedFolder === 'string' && typeof selectedPath === 'string' ? lookup.get(selectedFolder, selectedPath)?.id : undefined
  const workspaceId = typeof selectedName === 'string' ? names.get(selectedName) : undefined
  const unresolved = !selectedId && !workspaceId && typeof selectedName === 'string' && selectedName !== 'Sin proyecto' ? selectedName : null
  db.prepare('UPDATE workspace_selection SET workspace_id = ?, folder_id = ?, legacy_label = ? WHERE singleton = 1').run(selectedId ? null : workspaceId ?? null, selectedId ? String(selectedId) : null, unresolved)
  const conversations = read('state.convs')
  if (Array.isArray(conversations)) {
    const migrated = conversations.map(raw => {
      const conversation = record(raw)
      const id = conversation.kind === 'code' && !conversation.folderId && typeof conversation.env === 'string' ? names.get(conversation.env) : undefined
      return id ? { ...conversation, workspaceId: id } : raw
    })
    db.prepare("UPDATE preferences SET value = ? WHERE key = 'state.convs'").run(JSON.stringify(migrated))
  }
  db.exec("DELETE FROM preferences WHERE key IN ('pref.envs','pref.envPins','default.env','default.folder','default.folderId')")
}

/** Repairs profiles that already ran migration 4, without creating folders or changing authorizations. */
export function repairWorkspaceFolderLinks(db: DatabaseSync) {
  // Original v4 profiles did not retain an unresolved explicit UUID. New ones do.
  if (!db.prepare('PRAGMA table_info(workspace_folders)').all().some(column => column.name === 'legacy_folder_id')) {
    db.exec('ALTER TABLE workspace_folders ADD COLUMN legacy_folder_id TEXT')
  }
  const rows = db.prepare('SELECT workspace_id, position, legacy_path, legacy_folder_id FROM workspace_folders WHERE folder_id IS NULL ORDER BY workspace_id, position').all()
  const alreadyLinked = db.prepare('SELECT 1 FROM workspace_folders WHERE workspace_id = ? AND folder_id = ?')
  const repair = db.prepare('UPDATE workspace_folders SET folder_id = ?, legacy_path = NULL, legacy_folder_id = NULL WHERE workspace_id = ? AND position = ? AND folder_id IS NULL')
  for (const row of rows) {
    if (typeof row.legacy_path !== 'string') continue
    const id = recoverFolderId(db, row.legacy_path, typeof row.legacy_folder_id === 'string' ? row.legacy_folder_id : undefined)
    if (!id || alreadyLinked.get(String(row.workspace_id), id)) continue
    repair.run(id, String(row.workspace_id), Number(row.position))
  }
}
