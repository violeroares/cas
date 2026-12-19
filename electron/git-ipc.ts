import { record } from '../src/persistence-contract'
import type { GitReply, GitRequest } from '../src/git-contract'
import type { gitService } from './git-service'
import type { gitWatcher } from './git-watch'
import type { workspaces } from './workspaces'
import type { WorkspaceFolderScope } from './workspaces'
import { effectiveScopes } from './effective-scopes'
import { WorktreeUnavailableError, type WorktreeLinks } from './worktree-links'

export const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
const only = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key))

export function validSelection(value: unknown) {
  const selection = record(value)
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(selection).length !== 1) return false
  if (Object.hasOwn(selection, 'workspaceId')) return uuid(selection.workspaceId)
  if (Object.hasOwn(selection, 'folderId')) return uuid(selection.folderId)
  return Object.hasOwn(selection, 'folderIds') && Array.isArray(selection.folderIds) && selection.folderIds.length >= 1 && selection.folderIds.length <= 100 &&
    selection.folderIds.every(uuid) && new Set(selection.folderIds).size === selection.folderIds.length
}

export function validGitRequest(value: unknown): value is GitRequest {
  const request = record(value)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (request.action === 'unwatch') return only(request, ['action'])
  if (!uuid(request.conversationId) || !validSelection(request.selection) || (request.folderId !== undefined && !uuid(request.folderId))) return false
  if (request.action === 'status' || request.action === 'branches' || request.action === 'watch' || request.action === 'remote') return only(request, ['action', 'conversationId', 'selection', 'folderId'])
  if (request.action === 'log') return only(request, ['action', 'conversationId', 'selection', 'folderId', 'limit']) && (request.limit === undefined || Number.isInteger(request.limit) && (request.limit as number) >= 1 && (request.limit as number) <= 1000)
  if (request.action === 'diff') {
    return only(request, ['action', 'conversationId', 'selection', 'folderId', 'path', 'mode']) && (request.mode === undefined || request.mode === 'unstaged' || request.mode === 'staged' || request.mode === 'head') &&
      (request.path === undefined || typeof request.path === 'string' && request.path.length > 0 && request.path.length <= 1024)
  }
  return false
}

/** Main-side entry for `git:request`. The renderer only names a selection; Main binds and verifies the trusted folders. */
export function gitController(spaces: ReturnType<typeof workspaces>, service: ReturnType<typeof gitService>, watcher: ReturnType<typeof gitWatcher>, worktrees: () => WorktreeLinks | undefined) {
  async function scopeFor(request: Exclude<GitRequest, { action: 'unwatch' }>): Promise<WorkspaceFolderScope> {
    const bound = await spaces.bindLocalFileScopes(request.selection)
    // The conversation decides the effective directory. Without the worktree registry nothing is answered (never as Local by default).
    const links = worktrees()
    if (!links) throw new Error('El registro de worktrees no está disponible.')
    const { scopes } = await effectiveScopes(request.conversationId, bound, links)
    const scope = request.folderId ? scopes.find(item => item.root.folderId === request.folderId) : scopes[0]
    if (!scope) throw new Error('La carpeta no pertenece a la selección.')
    return scope
  }
  return {
    async request(value: unknown): Promise<GitReply> {
      if (!validGitRequest(value)) return { error: 'Solicitud de Git inválida.' }
      if (value.action === 'unwatch') { watcher.stop(); return { watching: false } }
      let scope: WorkspaceFolderScope
      try { scope = await scopeFor(value) } catch (error) { return { error: error instanceof WorktreeUnavailableError ? error.message : 'La carpeta no está disponible o no tiene confianza.' } }
      if (value.action === 'status') return { status: await service.status(scope) }
      if (value.action === 'branches') return { branches: await service.branches(scope) }
      if (value.action === 'remote') return { remote: await service.remote(scope) }
      if (value.action === 'log') return { log: await service.log(scope, { limit: value.limit }) }
      if (value.action === 'diff') return { diff: await service.diff(scope, { mode: value.mode, path: value.path }) }
      const located = await service.locate(scope)
      watcher.set([{ root: scope.root.path, ...(located.ok && !located.gitDir.toLowerCase().startsWith(scope.root.path.toLowerCase()) ? { gitDir: located.gitDir } : {}), ...(located.ok && located.commonDir ? { commonDir: located.commonDir } : {}) }])
      return { watching: true }
    },
  }
}
