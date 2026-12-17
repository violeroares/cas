import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './database'
import type { WorkspaceDraft, WorkspaceRecord, WorkspaceSelection, WorkspaceState } from '../src/environment-contract'
import type { localFolders } from './local-folders'

interface Link { folder_id: string | null; legacy_path: string | null; legacy_folder_id: string | null; branch: string | null; path: string | null }
const links = (db: DatabaseSync, id: string) => db.prepare(`SELECT w.folder_id, w.legacy_path, w.legacy_folder_id, w.branch, f.path FROM workspace_folders w
  LEFT JOIN local_folders f ON f.id = w.folder_id WHERE w.workspace_id = ? ORDER BY w.position`).all(id) as unknown as Link[]

export function workspaceState(db: DatabaseSync): WorkspaceState {
  const workspaces = db.prepare('SELECT * FROM workspaces ORDER BY favorite IS NULL, favorite, position').all().map(row => {
    const id = String(row.id), folders = links(db, id)
    return {
      id, name: String(row.name), kind: String(row.kind), machine: String(row.machine), host: String(row.host), repos: JSON.parse(String(row.repos)) as string[],
      favorite: row.favorite !== null, folders: folders.map(f => (f.path ?? f.legacy_path)!),
      folderIds: Object.fromEntries(folders.flatMap(f => f.folder_id ? [[f.path!, f.folder_id]] : [])),
      worktrees: Object.fromEntries(folders.flatMap(f => f.branch ? [[(f.path ?? f.legacy_path)!, f.branch]] : [])),
    } satisfies WorkspaceRecord
  })
  const selected = db.prepare('SELECT s.workspace_id, s.folder_id, f.path FROM workspace_selection s LEFT JOIN local_folders f ON f.id = s.folder_id').get()
  const workspace = workspaces.find(w => w.id === selected?.workspace_id)
  const folder = typeof selected?.path === 'string' ? selected.path : undefined
  return { workspaces, selection: workspace ? { workspaceId: workspace.id, env: workspace.name } : folder ? {
    folderId: String(selected?.folder_id), folder, env: folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder,
  } : { env: 'Sin proyecto' } }
}

export function workspaces(db: DatabaseSync, folders: ReturnType<typeof localFolders>) {
  const find = db.prepare('SELECT * FROM workspaces WHERE id = ?')
  const findFolder = db.prepare('SELECT id, trusted_at, trust_revision FROM local_folders WHERE id = ?')
  const updateLinks = db.prepare('INSERT INTO workspace_folders (workspace_id, position, folder_id, legacy_path, branch, legacy_folder_id) VALUES (?, ?, ?, ?, ?, ?)')
  const selection = db.prepare('UPDATE workspace_selection SET workspace_id = ?, folder_id = ?, legacy_label = NULL WHERE singleton = 1')

  async function save(draft: WorkspaceDraft, id?: string) {
    const previous = id ? find.get(id) : undefined
    if (id && !previous) throw new Error('Unknown workspace')
    const existing = id ? links(db, id) : []
    const verified = new Map<string, number>()
    for (const link of draft.folders) {
      if (link.folderId) {
        if (existing.some(row => row.folder_id === link.folderId)) continue
        const row = findFolder.get(link.folderId)
        const status = await folders.inspect(link.folderId)
        if (!row || status.trust !== 'granted' || status.availability?.status !== 'available') throw new Error('Folder unavailable')
        verified.set(link.folderId, Number(row.trust_revision))
      } else if (!existing.some(row => row.legacy_path === link.legacyPath)) throw new Error('Unknown legacy path')
    }
    const workspaceId = id ?? randomUUID()
    transaction(db, () => {
      for (const [folderId, revision] of verified) {
        const row = findFolder.get(folderId)
        if (!row || row.trusted_at === null || row.trust_revision !== revision) throw new Error('Folder trust changed')
      }
      if (id) {
        if (!db.prepare('UPDATE workspaces SET name = ?, machine = COALESCE(?, machine) WHERE id = ?').run(draft.name, draft.machine ?? null, id).changes) throw new Error('Unknown workspace')
        db.prepare('DELETE FROM workspace_folders WHERE workspace_id = ?').run(id)
      } else db.prepare(`INSERT INTO workspaces VALUES (?, ?, 'Local', 'Esta computadora', '', '[]',
        (SELECT COALESCE(MIN(position), 0) - 1 FROM workspaces), NULL)`).run(workspaceId, draft.name)
      draft.folders.forEach((link, index) => updateLinks.run(workspaceId, index, link.folderId ?? null, link.legacyPath ?? null, link.branch ?? null,
        link.legacyPath ? existing.find(row => row.legacy_path === link.legacyPath)?.legacy_folder_id ?? null : null))
    })
    return workspaceId
  }
  return {
    state: () => workspaceState(db),
    describe: (id: string) => find.get(id),
    contains: (id: string, folderId: string) => !!db.prepare('SELECT 1 FROM workspace_folders WHERE workspace_id = ? AND folder_id = ?').get(id, folderId),
    save,
    remove(id: string) {
      transaction(db, () => {
        const wasSelected = db.prepare('SELECT workspace_id FROM workspace_selection WHERE singleton = 1').get()?.workspace_id === id
        if (!db.prepare('DELETE FROM workspaces WHERE id = ?').run(id).changes) throw new Error('Unknown workspace')
        if (wasSelected) {
          const next = db.prepare("SELECT id FROM workspaces WHERE kind = 'Local' AND machine = 'Esta computadora' ORDER BY position LIMIT 1").get()
          selection.run(next ? String(next.id) : null, null)
        }
      })
    },
    favorite(id: string, favorite: boolean) {
      const row = find.get(id)
      if (!row) throw new Error('Unknown workspace')
      if ((row.favorite !== null) === favorite) return
      // Ordering of favorites is durable and independent of the label.
      transaction(db, () => {
        if (favorite) db.exec('UPDATE workspaces SET favorite = favorite + 1 WHERE favorite IS NOT NULL')
        db.prepare('UPDATE workspaces SET favorite = ? WHERE id = ?').run(favorite ? 0 : null, id)
      })
    },
    async select(value: WorkspaceSelection) {
      if (value.workspaceId) {
        const row = find.get(value.workspaceId)
        if (!row || row.kind !== 'Local' || row.machine !== 'Esta computadora') throw new Error('Workspace unavailable')
      }
      if (value.folderId) {
        const prior = findFolder.get(value.folderId)
        const status = await folders.inspect(value.folderId)
        const current = findFolder.get(value.folderId)
        if (!prior || !current || prior.trust_revision !== current.trust_revision || current.trusted_at === null || status.trust !== 'granted' || status.availability?.status !== 'available') throw new Error('Folder unavailable')
      }
      selection.run(value.workspaceId ?? null, value.folderId ?? null)
    },
  }
}
