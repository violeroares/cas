import { randomUUID } from 'node:crypto'
import { access, constants, opendir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { LOCAL_ENVIRONMENT_ID, type EnvironmentReply, type FolderRegistryItem, type FolderStatus, type SelectedFolder } from '../src/environment-contract'
import { folderIdentity } from './folder-identity'

interface FolderRow {
  id: string
  path: string
  file_identity: string
  trusted_at: number | null
  revoked_at: number | null
  trust_revision: number
  pinned: number
  removed: number
}

/** Main-only identity snapshot. Trust is a prerequisite, not an effective tool permission. */
export interface TrustedFolderRoot {
  readonly folderId: string
  readonly path: string
  readonly identity: string
  readonly revision: number
}

class FolderChangedError extends Error {}

/** Main checks metadata and accessibility only. This is not a filesystem tool or a sandbox. */
async function identifyFolder(candidate: string) {
  if (!path.isAbsolute(candidate)) throw new Error('Invalid folder')
  const canonical = path.normalize(await realpath(candidate))
  const metadata = await stat(canonical, { bigint: true })
  if (!metadata.isDirectory()) throw new FolderChangedError('Folder changed')
  if (metadata.ino === 0n) throw new Error('Folder identity unavailable')
  await access(canonical, constants.R_OK)
  const directory = await opendir(canonical)
  await directory.close()
  // Recheck the path after opening: a replacement must not inherit the earlier decision.
  const after = await stat(canonical, { bigint: true })
  if (!after.isDirectory() || folderIdentity(metadata) !== folderIdentity(after) || path.normalize(await realpath(candidate)) !== canonical) {
    throw new FolderChangedError('Folder changed')
  }
  return { path: canonical, identity: folderIdentity(after) }
}

export function localFolders(db: DatabaseSync, invalidatePending = () => {}, notifyChanged = () => {}, notifyRevoked: (folderId: string) => void = () => {}) {
  const find = db.prepare('SELECT * FROM local_folders WHERE path = ? AND file_identity = ?')
  const byId = db.prepare('SELECT * FROM local_folders WHERE id = ?')
  const insert = db.prepare('INSERT OR IGNORE INTO local_folders (id, path, file_identity) VALUES (?, ?, ?)')
  const trust = db.prepare('UPDATE local_folders SET trusted_at = ?, revoked_at = NULL, removed = 0, trust_revision = trust_revision + 1 WHERE id = ? AND trusted_at IS NULL AND trust_revision = ?')
  const revoke = db.prepare('UPDATE local_folders SET trusted_at = NULL, revoked_at = ?, trust_revision = trust_revision + 1 WHERE id = ?')
  const pin = db.prepare('UPDATE local_folders SET pinned = ? WHERE id = ? AND removed = 0')
  const worktreeDefault = db.prepare('INSERT INTO folder_worktree_defaults (folder_id, enabled) VALUES (?, ?) ON CONFLICT(folder_id) DO UPDATE SET enabled = excluded.enabled')
  const hide = db.prepare('UPDATE local_folders SET removed = 1 WHERE id = ? AND removed = 0')
  const register = db.prepare('UPDATE local_folders SET removed = 0 WHERE id = ? AND removed = 1')
  const temporary = new Map<string, Map<string, number>>()
  let selecting = false
  let generation = 0

  const service = {
    async inspect(folderId: string): Promise<FolderStatus> {
      const selection = { environmentId: LOCAL_ENVIRONMENT_ID, folderId }
      const row = byId.get(folderId) as unknown as FolderRow | undefined
      if (!row) return { selection, trust: 'unknown', authorizedCapabilities: [] }
      const unavailable = (reason: 'folder-changed' | 'folder-unavailable'): FolderStatus => ({ selection, trust: row.revoked_at !== null ? 'revoked' : 'unknown', authorizedCapabilities: [], availability: { status: 'unavailable', reason } })
      try {
        const current = await identifyFolder(row.path)
        const latest = byId.get(folderId) as unknown as FolderRow | undefined
        if (!latest || latest.trust_revision !== row.trust_revision) return service.inspect(folderId)
        if (current.path !== row.path || current.identity !== row.file_identity) return unavailable('folder-changed')
        if (latest.revoked_at !== null) return { selection, trust: 'revoked', authorizedCapabilities: [], availability: { status: 'unavailable', reason: 'revoked' } }
        return latest.trusted_at === null ? { selection, trust: 'not-granted', authorizedCapabilities: [], availability: { status: 'available' } } :
          { selection, trust: 'granted', authorizedCapabilities: [], localExecutionAuthorized: true, availability: { status: 'available' } }
      } catch (error) {
        const latest = byId.get(folderId) as unknown as FolderRow | undefined
        if (latest && latest.trust_revision !== row.trust_revision) return service.inspect(folderId)
        return unavailable(error instanceof FolderChangedError ? 'folder-changed' : 'folder-unavailable')
      }
    },
    async trustedRoot(folderId: string, chatSessionId?: string): Promise<TrustedFolderRoot | undefined> {
      if (chatSessionId) {
        const row = byId.get(folderId) as unknown as FolderRow | undefined
        const grants = temporary.get(chatSessionId)
        if (row && grants?.get(folderId) === row.trust_revision) {
          try {
            const actual = await identifyFolder(row.path)
            const current = byId.get(folderId) as unknown as FolderRow | undefined
            if (current?.trust_revision === row.trust_revision && grants.get(folderId) === row.trust_revision && actual.path === row.path && actual.identity === row.file_identity) {
              return Object.freeze({ folderId, path: row.path, identity: row.file_identity, revision: row.trust_revision })
            }
          } catch { /* same fail-closed identity check as persistent trust */ }
          grants.delete(folderId)
        }
      }
      const prior = byId.get(folderId) as unknown as FolderRow | undefined
      if (!prior || prior.trusted_at === null || prior.revoked_at !== null) return
      const status = await service.inspect(folderId)
      const current = byId.get(folderId) as unknown as FolderRow | undefined
      if (!current || current.trust_revision !== prior.trust_revision || current.trusted_at === null || current.revoked_at !== null ||
          status.trust !== 'granted' || status.availability?.status !== 'available') return
      return Object.freeze({ folderId, path: current.path, identity: current.file_identity, revision: current.trust_revision })
    },
    revoke(folderId: string): boolean {
      if (!revoke.run(Date.now(), folderId).changes) return false
      for (const grants of temporary.values()) grants.delete(folderId)
      generation++
      notifyRevoked(folderId)
      invalidatePending()
      notifyChanged()
      return true
    },
    pin(folderId: string, pinned: boolean): boolean {
      if (!pin.run(pinned ? 1 : 0, folderId).changes) return false
      notifyChanged()
      return true
    },
    /** Preference that starts new sessions on this folder in Worktree mode. It never changes a session that already exists. */
    setWorktreeDefault(folderId: string, enabled: boolean): boolean {
      if (!byId.get(folderId)) return false
      worktreeDefault.run(folderId, enabled ? 1 : 0)
      notifyChanged()
      return true
    },
    remove(folderId: string): boolean {
      if (!hide.run(folderId).changes) return false
      notifyChanged()
      return true
    },
    async registry(): Promise<FolderRegistryItem[]> {
      const started = generation
      const rows = db.prepare('SELECT * FROM local_folders WHERE id NOT IN (SELECT folder_id FROM session_folders WHERE kept = 0) ORDER BY pinned DESC, path, id').all() as unknown as FolderRow[]
      const defaults = new Set((db.prepare('SELECT folder_id FROM folder_worktree_defaults WHERE enabled = 1').all() as unknown as { folder_id: string }[]).map(row => row.folder_id))
      const linked = db.prepare('SELECT w.id, w.name FROM workspaces w JOIN workspace_folders f ON f.workspace_id = w.id WHERE f.folder_id = ? ORDER BY w.name')
      const result: FolderRegistryItem[] = []
      for (const row of rows) {
        const status = await service.inspect(row.id)
        const latest = byId.get(row.id) as unknown as FolderRow | undefined
        if (!latest) continue
        result.push({ folderId: row.id, path: row.path, status, canRevoke: latest.trusted_at !== null, pinned: latest.pinned === 1, worktreeDefault: defaults.has(row.id), removed: latest.removed === 1, workspaces: linked.all(row.id) as unknown as { id: string; name: string }[] })
      }
      return started === generation ? result.sort((a, b) => Number(b.pinned) - Number(a.pinned)) : service.registry()
    },
    async trustedFolders(): Promise<SelectedFolder[]> {
      const started = generation
      const rows = db.prepare('SELECT * FROM local_folders WHERE trusted_at IS NOT NULL AND id NOT IN (SELECT folder_id FROM session_folders WHERE kept = 0) ORDER BY pinned DESC, path, id').all() as unknown as FolderRow[]
      const result = []
      for (const row of rows) {
        const status = await service.inspect(row.id)
        if (status.trust === 'granted' && status.availability?.status === 'available') result.push({ selection: status.selection, path: row.path })
      }
      return started === generation ? result : service.trustedFolders()
    },
    async authorizeChat(folderId: string, sessionId: string, confirm: (canonical: string) => Promise<boolean | 'temporary'>, active = () => true): Promise<EnvironmentReply> {
      const root = await service.trustedRoot(folderId, sessionId)
      if (root) return { folder: { selection: { environmentId: LOCAL_ENVIRONMENT_ID, folderId }, path: root.path } }
      const row = byId.get(folderId) as unknown as FolderRow | undefined
      if (!row) return { error: 'Carpeta desconocida.' }
      return service.select(async () => row.path, confirm, active, folderId, false, sessionId)
    },
    async chatRegistry(sessionId: string): Promise<FolderRegistryItem[]> {
      const items = await service.registry()
      return Promise.all(items.map(async item => {
        if (item.status.trust === 'granted' || !await service.trustedRoot(item.folderId, sessionId)) return item
        return { ...item, status: { selection: item.status.selection, trust: 'granted' as const, authorizedCapabilities: [], availability: { status: 'available' as const } } }
      }))
    },
    async reauthorize(folderId: string, confirm: (canonical: string) => Promise<boolean>, active = () => true): Promise<EnvironmentReply> {
      const row = byId.get(folderId) as unknown as FolderRow | undefined
      if (!row) return { error: 'Carpeta desconocida.' }
      return service.select(async () => row.path, confirm, active, folderId)
    },
    async register(pick: () => Promise<string | null>, active = () => true): Promise<EnvironmentReply> {
      return service.select(pick, async () => false, active, undefined, true)
    },
    async select(pick: () => Promise<string | null>, confirm: (canonical: string) => Promise<boolean | 'temporary'>, active = () => true, expectedId?: string, registerOnly = false, chatSessionId?: string): Promise<EnvironmentReply> {
      if (selecting) return { error: 'Ya hay una selección de carpeta en curso.' }
      selecting = true
      const started = generation
      const valid = () => active() && started === generation
      try {
        const chosen = await pick()
        if (!chosen || !valid()) return { cancelled: true }
        const selected = await identifyFolder(chosen)
        if (!valid()) return { cancelled: true }
        // Restoring an existing link must never register or authorize a replacement identity.
        const inserted = !expectedId ? insert.run(randomUUID(), selected.path, selected.identity).changes : 0
        const row = find.get(selected.path, selected.identity) as unknown as FolderRow | undefined
        if (!row || expectedId && row.id !== expectedId) return { error: 'La identidad de la carpeta cambió. Volvé a elegirla para registrar la nueva identidad.' }
        const decision = !registerOnly && row.trusted_at === null ? await confirm(selected.path) : true
        if (!decision || decision === 'temporary' && !chatSessionId) return { cancelled: true }
        const current = await identifyFolder(chosen)
        if (!valid()) return { cancelled: true }
        if (current.path !== selected.path || current.identity !== selected.identity) {
          return { error: 'La carpeta cambió durante la selección. Volvé a elegirla.' }
        }
        const latest = byId.get(row.id) as unknown as FolderRow | undefined
        if (!latest || latest.trust_revision !== row.trust_revision) return { cancelled: true }
        if (registerOnly) {
          if (register.run(row.id).changes || inserted) notifyChanged()
        } else if (decision === 'temporary' && chatSessionId) {
          const grants = temporary.get(chatSessionId) ?? new Map<string, number>()
          grants.set(row.id, row.trust_revision)
          temporary.set(chatSessionId, grants)
          notifyChanged()
        } else if (row.trusted_at === null) {
          if (!trust.run(Date.now(), row.id, row.trust_revision).changes) return { cancelled: true }
          generation++
          notifyChanged()
        } else if (register.run(row.id).changes || expectedId) notifyChanged()
        return { folder: { selection: { environmentId: LOCAL_ENVIRONMENT_ID, folderId: row.id }, path: row.path } }
      } catch {
        return { error: 'No se pudo verificar o guardar la carpeta local.' }
      } finally {
        selecting = false
      }
    },
  }
  return service
}
