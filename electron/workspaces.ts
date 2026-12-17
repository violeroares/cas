import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './database'
import { LOCAL_ENVIRONMENT_ID, type ExecutionSelection, type WorkspaceDraft, type WorkspaceRecord, type WorkspaceSelection, type WorkspaceState } from '../src/environment-contract'
import type { localFolders, TrustedFolderRoot } from './local-folders'

interface Link { folder_id: string | null; legacy_path: string | null; legacy_folder_id: string | null; branch: string | null; path: string | null }
/** In-process scope bound to one workspace link and the current trust revision. */
export interface WorkspaceFolderScope {
  readonly workspaceId?: string
  readonly root: TrustedFolderRoot
  verify(): Promise<void>
}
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
  const selected = db.prepare('SELECT workspace_id FROM workspace_selection').get()
  const selectedFolders = db.prepare('SELECT s.folder_id, f.path FROM workspace_selected_folders s JOIN local_folders f ON f.id = s.folder_id ORDER BY s.position').all()
  const workspace = workspaces.find(w => w.id === selected?.workspace_id)
  const folder = typeof selectedFolders[0]?.path === 'string' ? selectedFolders[0].path : undefined
  return { workspaces, selection: workspace ? { workspaceId: workspace.id, env: workspace.name } : folder ? {
    folderId: String(selectedFolders[0].folder_id), folder, ...(selectedFolders.length > 1 ? { folderIds: selectedFolders.map(item => String(item.folder_id)) } : {}), env: selectedFolders.length > 1 ? `${selectedFolders.length} carpetas` : folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder,
  } : { env: 'Sin proyecto' } }
}

export function workspaces(db: DatabaseSync, folders: ReturnType<typeof localFolders>, notifyInvalidated: (workspaceId: string) => void = () => {}) {
  const find = db.prepare('SELECT * FROM workspaces WHERE id = ?')
  const findFolder = db.prepare('SELECT id, path, trusted_at, trust_revision FROM local_folders WHERE id = ?')
  const updateLinks = db.prepare('INSERT INTO workspace_folders (workspace_id, position, folder_id, legacy_path, branch, legacy_folder_id) VALUES (?, ?, ?, ?, ?, ?)')
  const selection = db.prepare('UPDATE workspace_selection SET workspace_id = ?, folder_id = ?, legacy_label = NULL WHERE singleton = 1')
  const selectFolders = db.prepare('INSERT INTO workspace_selected_folders (folder_id, position) VALUES (?, ?)')
  const linked = db.prepare('SELECT 1 FROM workspace_folders WHERE workspace_id = ? AND folder_id = ?')
  const revisions = new Map<string, number>()
  const revision = (id: string) => revisions.get(id) ?? 0
  const invalidate = (id: string) => {
    revisions.set(id, revision(id) + 1)
    notifyInvalidated(id)
  }
  const isLinkedLocal = (workspaceId: string, folderId: string) => {
    const row = find.get(workspaceId)
    return !!row && row.kind === 'Local' && row.machine === 'Esta computadora' && !!linked.get(workspaceId, folderId)
  }

  async function bindFolderScope(execution: ExecutionSelection, chatSessionId?: string): Promise<WorkspaceFolderScope> {
    const { workspaceId, folderId, folderIds, environmentId, mode } = execution
    if (mode === 'local-isolated') throw new Error('Local aislado no está disponible.')
    if (environmentId === LOCAL_ENVIRONMENT_ID && mode === 'local-trusted' && !workspaceId && folderId && folderIds?.includes(folderId)) {
      const root = await folders.trustedRoot(folderId, chatSessionId)
      if (!root) throw new Error('La carpeta no dispone de confianza vigente.')
      return Object.freeze({ root, async verify() {
        const current = await folders.trustedRoot(folderId, chatSessionId)
        if (!current || current.revision !== root.revision || current.path !== root.path || current.identity !== root.identity) throw new Error('El alcance de confianza dejó de estar vigente.')
      } })
    }
    if (environmentId !== LOCAL_ENVIRONMENT_ID || !workspaceId || !folderId || !isLinkedLocal(workspaceId, folderId)) throw new Error('Carpeta fuera del alcance del entorno.')
    const boundRevision = revision(workspaceId)
    const root = await folders.trustedRoot(folderId, chatSessionId)
    if (!root || boundRevision !== revision(workspaceId) || !isLinkedLocal(workspaceId, folderId)) throw new Error('La carpeta no dispone de confianza vigente.')
    return Object.freeze({ workspaceId, root, async verify() {
      const linkedNow = () => boundRevision === revision(workspaceId) && isLinkedLocal(workspaceId, folderId)
      if (!linkedNow()) throw new Error('El vínculo del entorno dejó de estar vigente.')
      const current = await folders.trustedRoot(folderId, chatSessionId)
      if (!current || current.revision !== root.revision || current.path !== root.path || current.identity !== root.identity || !linkedNow()) throw new Error('El alcance de confianza dejó de estar vigente.')
    } })
  }

  /** Resolve a session's Main-owned selection once; each bound root retains its own trust revision. */
  async function bindLocalFileScopes(selection: WorkspaceSelection, chatSessionId?: string): Promise<readonly WorkspaceFolderScope[]> {
    const workspaceId = selection.workspaceId
    const selectedLinks = workspaceId ? links(db, workspaceId) : undefined
    if (selectedLinks?.some(link => !link.folder_id)) throw new Error('El entorno contiene carpetas sin identidad verificada.')
    const ids = selectedLinks ? selectedLinks.map(link => link.folder_id!) : selection.folderIds ?? (selection.folderId ? [selection.folderId] : [])
    if (!ids.length || new Set(ids).size !== ids.length) throw new Error('La selección no contiene carpetas válidas.')
    const scopes = await Promise.all(ids.map(folderId => bindFolderScope({ environmentId: LOCAL_ENVIRONMENT_ID,
      mode: 'local-trusted', folderId, ...(workspaceId ? { workspaceId } : { folderIds: ids }) }, chatSessionId)))
    await Promise.all(scopes.map(scope => scope.verify()))
    return Object.freeze(scopes)
  }

  async function resolveSelection(value: WorkspaceSelection) {
    const workspaceId = value.workspaceId
    const row = workspaceId ? find.get(workspaceId) : undefined
    if (workspaceId && (!row || row.kind !== 'Local' || row.machine !== 'Esta computadora')) throw new Error('Workspace unavailable')
    const before = workspaceId ? revision(workspaceId) : undefined
    const ids = workspaceId ? links(db, workspaceId).flatMap(link => link.folder_id ? [link.folder_id] : []) : value.folderIds ?? (value.folderId ? [value.folderId] : [])
    const verified = new Map<string, number>()
    for (const id of ids) {
      const prior = findFolder.get(id)
      const status = await folders.inspect(id)
      const current = findFolder.get(id)
      if (!prior || !current || prior.trust_revision !== current.trust_revision || current.trusted_at === null || status.trust !== 'granted' || status.availability?.status !== 'available') throw new Error('Folder unavailable')
      verified.set(id, Number(current.trust_revision))
    }
    const verify = () => {
      if (workspaceId && before !== revision(workspaceId)) throw new Error('Workspace selection changed')
      for (const [id, revision] of verified) if (findFolder.get(id)?.trust_revision !== revision) throw new Error('Folder trust changed')
    }
    verify()
    const folder = ids.length ? String(findFolder.get(ids[0])?.path) : undefined
    const selected: WorkspaceState['selection'] = workspaceId ? { workspaceId, env: String(find.get(workspaceId)?.name) } : folder ? {
      folderId: ids[0], folder, ...(ids.length > 1 ? { folderIds: ids } : {}), env: ids.length > 1 ? `${ids.length} carpetas` : folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder,
    } : { env: 'Sin proyecto' }
    return { selected, ids, verify }
  }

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
        if (!row || !status.availability || (status.availability.status !== 'available' && !(status.trust === 'revoked' && status.availability.reason === 'revoked'))) throw new Error('Folder unavailable')
        verified.set(link.folderId, Number(row.trust_revision))
      } else if (!existing.some(row => row.legacy_path === link.legacyPath)) throw new Error('Unknown legacy path')
    }
    const workspaceId = id ?? randomUUID()
    let scopeChanged = false
    transaction(db, () => {
      for (const [folderId, revision] of verified) {
        const row = findFolder.get(folderId)
        if (!row || row.trust_revision !== revision) throw new Error('Folder registration changed')
      }
      if (id) {
        const current = find.get(id)
        if (!current) throw new Error('Unknown workspace')
        const previousIds = links(db, id).flatMap(link => link.folder_id ? [link.folder_id] : []).sort()
        const nextIds = draft.folders.flatMap(link => link.folderId ? [link.folderId] : []).sort()
        scopeChanged = previousIds.join('\0') !== nextIds.join('\0') || (draft.machine !== undefined && draft.machine !== current.machine)
        if (!db.prepare('UPDATE workspaces SET name = ?, machine = COALESCE(?, machine) WHERE id = ?').run(draft.name, draft.machine ?? null, id).changes) throw new Error('Unknown workspace')
        db.prepare('DELETE FROM workspace_folders WHERE workspace_id = ?').run(id)
      } else db.prepare(`INSERT INTO workspaces VALUES (?, ?, 'Local', 'Esta computadora', '', '[]',
        (SELECT COALESCE(MIN(position), 0) - 1 FROM workspaces), NULL)`).run(workspaceId, draft.name)
      draft.folders.forEach((link, index) => updateLinks.run(workspaceId, index, link.folderId ?? null, link.legacyPath ?? null, link.branch ?? null,
        link.legacyPath ? existing.find(row => row.legacy_path === link.legacyPath)?.legacy_folder_id ?? null : null))
    })
    if (scopeChanged) invalidate(workspaceId)
    return workspaceId
  }
  return {
    state: () => workspaceState(db),
    describe: (id: string) => find.get(id),
    contains: (id: string, folderId: string) => !!linked.get(id, folderId),
    bindFolderScope,
    bindLocalFileScopes,
    async resolveSelection(value: WorkspaceSelection) { return (await resolveSelection(value)).selected },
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
      invalidate(id)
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
      const resolved = await resolveSelection(value)
      transaction(db, () => {
        resolved.verify()
        selection.run(value.workspaceId ?? null, null)
        db.exec('DELETE FROM workspace_selected_folders')
        if (!value.workspaceId) resolved.ids.forEach((folderId, index) => selectFolders.run(folderId, index))
      })
    },
  }
}
