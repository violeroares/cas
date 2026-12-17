import { randomUUID } from 'node:crypto'
import { access, constants, opendir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { LOCAL_ENVIRONMENT_ID, type EnvironmentReply, type FolderStatus } from '../src/environment-contract'

interface FolderRow {
  id: string
  path: string
  file_identity: string
  trusted_at: number | null
}

/** Main checks metadata and accessibility only. This is not a filesystem tool or a sandbox. */
async function identifyFolder(candidate: string) {
  if (!path.isAbsolute(candidate)) throw new Error('Invalid folder')
  const canonical = path.normalize(await realpath(candidate))
  const metadata = await stat(canonical, { bigint: true })
  if (!metadata.isDirectory() || metadata.ino === 0n) throw new Error('Folder identity unavailable')
  await access(canonical, constants.R_OK)
  const directory = await opendir(canonical)
  await directory.close()
  // Recheck the path after opening: a replacement must not inherit the earlier decision.
  const after = await stat(canonical, { bigint: true })
  const identity = (value: typeof metadata) => [value.dev, value.ino, value.birthtimeNs].join(':')
  if (identity(metadata) !== identity(after) || path.normalize(await realpath(candidate)) !== canonical) {
    throw new Error('Folder changed')
  }
  return { path: canonical, identity: identity(after) }
}

export function localFolders(db: DatabaseSync) {
  const find = db.prepare('SELECT * FROM local_folders WHERE path = ? AND file_identity = ?')
  const byId = db.prepare('SELECT * FROM local_folders WHERE id = ?')
  const insert = db.prepare('INSERT OR IGNORE INTO local_folders (id, path, file_identity) VALUES (?, ?, ?)')
  const trust = db.prepare('UPDATE local_folders SET trusted_at = ? WHERE id = ? AND trusted_at IS NULL')
  let selecting = false

  const service = {
    async inspect(folderId: string): Promise<FolderStatus> {
      const selection = { environmentId: LOCAL_ENVIRONMENT_ID, folderId }
      const row = byId.get(folderId) as unknown as FolderRow | undefined
      if (!row) return { selection, trust: 'unknown', authorizedCapabilities: [] }
      try {
        const current = await identifyFolder(row.path)
        if (current.path !== row.path || current.identity !== row.file_identity) {
          return { selection, trust: 'unknown', authorizedCapabilities: [], availability: { status: 'unavailable', reason: 'folder-changed' } }
        }
        return { selection, trust: row.trusted_at === null ? 'not-granted' : 'granted', authorizedCapabilities: [], availability: { status: 'available' } }
      } catch {
        return { selection, trust: 'unknown', authorizedCapabilities: [], availability: { status: 'unavailable', reason: 'folder-unavailable' } }
      }
    },
    async trustedFolders() {
      const rows = db.prepare('SELECT * FROM local_folders WHERE trusted_at IS NOT NULL ORDER BY path').all() as unknown as FolderRow[]
      const result = []
      for (const row of rows) {
        const status = await service.inspect(row.id)
        if (status.trust === 'granted' && status.availability?.status === 'available') result.push({ selection: status.selection, path: row.path })
      }
      return result
    },
    async select(pick: () => Promise<string | null>, confirm: (canonical: string) => Promise<boolean>, active = () => true): Promise<EnvironmentReply> {
      if (selecting) return { error: 'Ya hay una selección de carpeta en curso.' }
      selecting = true
      try {
        const chosen = await pick()
        if (!chosen || !active()) return { cancelled: true }
        const selected = await identifyFolder(chosen)
        if (!active()) return { cancelled: true }
        insert.run(randomUUID(), selected.path, selected.identity)
        const row = find.get(selected.path, selected.identity) as unknown as FolderRow
        if (row.trusted_at === null && !await confirm(selected.path)) return { cancelled: true }
        const current = await identifyFolder(chosen)
        if (!active()) return { cancelled: true }
        if (current.path !== selected.path || current.identity !== selected.identity) {
          return { error: 'La carpeta cambió durante la selección. Volvé a elegirla.' }
        }
        if (row.trusted_at === null) trust.run(Date.now(), row.id)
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
