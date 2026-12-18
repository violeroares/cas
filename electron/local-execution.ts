import { contextDestination } from './context-destination'
import { defineTool } from '@earendil-works/pi-coding-agent'
import { LOCAL_ENVIRONMENT_ID, type ExecutionSelection, type WorkspaceSelection } from '../src/environment-contract'
import type { ExecutionProtection } from './execution-protection'
import { createLocalFileTools } from './local-file-tools'
import { localProcessSupervisor } from './local-process-tools'
import { powerShellClassifier } from './powershell-policy'
import type { workspaces } from './workspaces'
import type { WorktreeLinks } from './worktree-links'

/** Main-owned preparation and lifecycle. Consumers explicitly select available tools. */
export function localExecutionService(protection: ExecutionProtection, options: { worktrees?: () => WorktreeLinks | undefined } = {}) {
  const processes = localProcessSupervisor(protection)
  const classifier = powerShellClassifier(protection)
  const sessions = new Map<string, symbol>()
  const closingSessions = new Set<string>()
  let closing = false

  return {
    async prepare(spaces: ReturnType<typeof workspaces>, sessionId: string, execution: ExecutionSelection, chat = false, allowUnmarked = chat) {
      if (execution.environmentId !== LOCAL_ENVIRONMENT_ID || execution.mode !== 'local-trusted') throw new Error('Modalidad de ejecución no disponible.')
      if (closing || !sessionId || sessions.has(sessionId) || closingSessions.has(sessionId)) throw new Error('La sesión de ejecución no está disponible.')
      const { workspaceId, folderId, folderIds } = execution
      if (workspaceId && (folderId || folderIds) || folderIds && folderId && folderIds[0] !== folderId) throw new Error('Selección de ejecución ambigua.')
      const selection: WorkspaceSelection = workspaceId ? { workspaceId } : folderIds ? { folderIds } : folderId ? { folderId } : {}
      const token = Symbol(sessionId)
      sessions.set(sessionId, token)
      const stillActive = () => { if (closing || sessions.get(sessionId) !== token) throw new Error('La sesión de ejecución dejó de estar vigente.') }
      try {
        const bound = await spaces.bindLocalFileScopes(selection, chat ? sessionId : undefined)
        stillActive()
        // E4.4.1: a session linked to worktrees resolves its effective directories first. An unusable worktree stops the run with an explicit
        // error, never falling back to the original repository. Using a worktree as the working directory arrives with E4.4.3, so until then
        // a usable link is refused too instead of silently running in the original folder.
        const effective = await options.worktrees?.()?.resolve(sessionId, bound.map(scope => ({ folderId: scope.root.folderId, path: scope.root.path })))
        if (effective?.some(entry => entry.worktreeId)) throw new Error('Los worktrees todavía no están disponibles como directorio de trabajo.')
        const scopes = bound.map(scope => Object.freeze({ ...scope, async verify() {
          stillActive()
          await scope.verify()
          protection.assertPath(scope.root.path)
          stillActive()
        } }))
        await Promise.all(scopes.map(scope => scope.verify()))
        stillActive()
        const files = createLocalFileTools(scopes, protection)
        const shell = processes.createTool(sessionId, scopes)
        const [read, write, edit, ls, find] = files.tools
        // Explicitly inactive definitions. Each mode chooses its available tools through Pi's public customTools API.
        const tools = [defineTool({ ...read, defaultActive: false }), defineTool({ ...write, defaultActive: false }),
          defineTool({ ...edit, defaultActive: false }), defineTool({ ...ls, defaultActive: false }),
          defineTool({ ...find, defaultActive: false }), defineTool({ ...shell, defaultActive: false })] as const
        return { cwd: files.cwd, roots: scopes.map(scope => scope.root), tools, commands: { readOnly: (command: string, signal?: AbortSignal) => classifier.readOnly(command, files.cwd, sessionId, signal), commit: (command: string, signal?: AbortSignal) => classifier.commit(command, files.cwd, sessionId, signal) }, destination: contextDestination(scopes, sessionId, stillActive, allowUnmarked) }
      } catch (error) {
        if (sessions.get(sessionId) === token) sessions.delete(sessionId)
        throw error
      }
    },
    revokeFolder: processes.revokeFolder,
    invalidateWorkspace: processes.invalidateWorkspace,
    async closeSession(sessionId: string) {
      if (closingSessions.has(sessionId)) throw new Error('La sesión ya está cerrando.')
      closingSessions.add(sessionId)
      sessions.delete(sessionId)
      classifier.close(sessionId)
      try { await processes.closeSession(sessionId) }
      finally { closingSessions.delete(sessionId) }
    },
    async shutdown() {
      closing = true
      sessions.clear()
      classifier.shutdown()
      await processes.shutdown()
    },
  }
}
