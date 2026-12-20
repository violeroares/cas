import path from 'node:path'
import { createHash } from 'node:crypto'
import { redactText } from './execution-protection'
import { executionGrants, explicitGrant, type GrantStore } from './execution-grants'
import { gitLocalProblem } from './git-local-policy'
import { hookBaselines, hookState } from './git-hooks'
import { planRun } from './runner-plan'
import { toolEnvironment } from './execution-protection'
import { resolveGitExecutable } from './git-executable'
import { classifyOperation, type Classification, type OperationScope } from './operation-classifier'
import { gitMetadataGuard } from './git-metadata'
import { contextDestination } from './context-destination'
import { defineTool } from '@earendil-works/pi-coding-agent'
import { LOCAL_ENVIRONMENT_ID, type ExecutionSelection, type WorkspaceSelection } from '../src/environment-contract'
import type { ExecutionProtection } from './execution-protection'
import { effectiveScopes } from './effective-scopes'
import { createLocalFileTools } from './local-file-tools'
import { localProcessSupervisor } from './local-process-tools'
import { commandName, powerShellClassifier } from './powershell-policy'
import type { workspaces } from './workspaces'
import type { WorktreeLinks } from './worktree-links'

type CommandOperation = Classification & {
  run?: { signature: string; fingerprint: string }; granted?: boolean; verified?: boolean
  /** A check of the repository failed: the command is not what it seemed. */
  downgraded?: boolean
  /** Permisos 2.7: the user saved this exact command for the project, and how to save it (only when it can be saved). */
  saved?: boolean; remember?: () => void
}
/** Main-owned preparation and lifecycle. Consumers explicitly select available tools. */
export function localExecutionService(protection: ExecutionProtection, options: { worktrees?: () => WorktreeLinks | undefined; grantStore?: () => GrantStore | undefined } = {}) {
  const processes = localProcessSupervisor(protection)
  const classifier = powerShellClassifier(protection)
  /** Explicit grants for test and build runs (2.4). Nothing in the authorization flow adds to it; the future interface for wider scopes (2.7) will. */
  const grants = executionGrants(Date.now, options.grantStore)
  const sessionWorkspace = new Map<string, string>()
  /** Git hooks as first seen, before any tool of a session runs. */
  const hooks = hookBaselines()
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
      if (workspaceId) sessionWorkspace.set(sessionId, workspaceId)
      const token = Symbol(sessionId)
      sessions.set(sessionId, token)
      const stillActive = () => { if (closing || sessions.get(sessionId) !== token) throw new Error('La sesión de ejecución dejó de estar vigente.') }
      try {
        const bound = await spaces.bindLocalFileScopes(selection, chat ? sessionId : undefined)
        stillActive()
        // E4.4.3: the effective directory of every selected folder. Local sessions keep their scopes; a session linked to a CAS worktree gets the
        // equivalent directories inside it, and an unusable worktree stops the run instead of falling back to the original repository.
        const { scopes: effective, shield } = await effectiveScopes(sessionId, bound, options.worktrees?.(), roots => gitMetadataGuard(roots, protection))
        stillActive()
        const scopes = effective.map(scope => Object.freeze({ ...scope, async verify() {
          stillActive()
          await scope.verify()
          protection.assertPath(scope.root.path)
          stillActive()
        } }))
        await Promise.all(scopes.map(scope => scope.verify()))
        stillActive()
        const files = createLocalFileTools(scopes, protection, shield)
        const shell = processes.createTool(sessionId, scopes)
        const [read, write, edit, ls, find] = files.tools
        // Explicitly inactive definitions. Each mode chooses its available tools through Pi's public customTools API.
        const tools = [defineTool({ ...read, defaultActive: false }), defineTool({ ...write, defaultActive: false }),
          defineTool({ ...edit, defaultActive: false }), defineTool({ ...ls, defaultActive: false }),
          defineTool({ ...find, defaultActive: false }), defineTool({ ...shell, defaultActive: false })] as const
        const operationScope: OperationScope = {
          cwd: files.cwd, roots: scopes.map(scope => scope.root.path),
          reserved: target => { try { return shield.blocked(target) || shield.protectedForWrite(target) || protection.protectedPath(target) } catch { return true } },
          readOnly: { isProtected: value => { try { return protection.protectedPath(path.resolve(files.cwd, value)) } catch { return true } }, sameDirectory: value => !!value && !/[*?[\]]/.test(value) && path.resolve(files.cwd, value).toLowerCase() === path.resolve(files.cwd).toLowerCase() },
        }
        const git = resolveGitExecutable()
        if (!chat && git) await Promise.all(scopes.map(async scope => hooks.observe(await hookState(git, protection, scope.root.path))))
        stillActive()
        classifier.warm()
        return { cwd: files.cwd, preview: files.preview, rejected: files.rejected, roots: scopes.map(scope => scope.root), tools, commands: {
          /**
           * E4.4.6: what a command or a file operation touches, to recognize it if it is proposed again after an interruption: the files the classifier
           * proves, the Git operation, and the command as PowerShell parses it (spacing, quoting, comments and known aliases do not matter).
           */
          targets: async (tool: string, value: string, signal?: AbortSignal): Promise<string[]> => {
            const file = (target: string) => { const resolved = path.resolve(files.cwd, target); return 'file:' + (process.platform === 'win32' ? resolved.toLowerCase() : resolved) }
            if (tool !== 'powershell') return [file(value)]
            const text = ['text:' + files.cwd + ':' + value.trim().replace(/\s+/g, ' ')]
            try {
              const parsed = await classifier.parseCommand(value, sessionId, signal)
              if (!parsed || parsed.errors) return text
              const result = classifyOperation(parsed, operationScope)
              const plain = parsed.commands.every(command => command.name && command.elements.every(element => element.k === 'p' || element.k === 's' || element.k === 'c'))
              return [...(plain && !parsed.redirects?.length && !parsed.members?.length
                ? ['cmd:' + files.cwd + ':' + JSON.stringify(parsed.commands.map(command => [commandName(command.name!), command.elements.map(element => element.k === 'p' ? ['-', element.n?.toLowerCase(), element.av ?? null] : element.v ?? element.x)]))] : text),
                ...result.effects.map(effect => file(effect.path)), ...(result.git ? ['git:' + files.cwd + ':' + JSON.stringify([result.git.sub, result.git.args])] : [])]
            } catch { return text }
          },
          wasInterrupted: (id: string) => processes.wasInterrupted(id),
          readOnly: (command: string, signal?: AbortSignal) => classifier.readOnly(command, files.cwd, sessionId, signal), commit: (command: string, signal?: AbortSignal) => classifier.commit(command, files.cwd, sessionId, signal), commitHead: (command: string, signal?: AbortSignal) => classifier.commitHead(command, files.cwd, sessionId, signal),
          /** Permisos 2.1: what the command would do (class and file effects), from the real parser and the effective environment. Computed; no decision uses it yet. */
          classify: async (command: string, signal?: AbortSignal) => classifyOperation(await classifier.parseCommand(command, sessionId, signal), operationScope),
          /**
           * Permisos 2.2: the class the permission policy decides on. Read-only (`R`) is only what the established read-only check also verifies in this repository
           * (trusted Git executable, no configuration that makes Git run programs); a command the tree calls read-only but that check does not is `U`.
           */
          operation: async (command: string, signal?: AbortSignal): Promise<CommandOperation> => {
            const owner = scopes.find(scope => { const relative = path.relative(scope.root.path, files.cwd); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)) })
            /**
             * "Permitir siempre" (2.7) is for this exact command, in this directory, with the class it has now: if it later means something else (a check fails,
             * a test script changes) the saved permission no longer matches. Remote and destructive commands, and ones whose verification failed, keep asking.
             */
            const saveable = async (result: CommandOperation): Promise<CommandOperation> => {
              if (!owner || result.downgraded || ['G2', 'X', 'P'].includes(result.class) || result.class === 'T' && !result.run || command.length > 2000) return result
              // A command that carries a stored credential is never written to the database.
              const secrets = await protection.secrets().catch(() => undefined)
              if (!secrets || redactText(command, secrets) !== command) return result
              const signature = createHash('sha256').update(JSON.stringify(['command', result.class, files.cwd, command])).digest('hex')
              const fingerprint = result.run?.fingerprint ?? signature
              const folder = { folderId: owner.root.folderId, identity: owner.root.identity }
              return { ...result, saved: grants.matches(signature, fingerprint, { sessionId, folder }),
                remember: () => { grants.add(explicitGrant({ scope: 'project', folderId: folder.folderId, identity: folder.identity, signature, fingerprint, command, cwd: files.cwd })) } }
            }
            const classified = async (): Promise<CommandOperation> => {
            const result = classifyOperation(await classifier.parseCommand(command, sessionId, signal), operationScope)
            if (result.class === 'R' && !await classifier.readOnly(command, files.cwd, sessionId, signal)) return { class: 'U', effects: [], reason: 'Lectura que no se pudo verificar en este repositorio.', downgraded: true }
            if (result.class === 'T') {
              // Permisos 2.4: a test or build runs project code. It is only covered by an explicit grant for this exact run; otherwise it asks, and the one-time
              // authorization is bound to `run.fingerprint` (what the run is defined by) so a change between the request and the answer voids it.
              if (!result.runner) return result
              const plan = await planRun(result.runner, { cwd: files.cwd, roots: operationScope.roots, reserved: operationScope.reserved, env: toolEnvironment(process.env, protection) })
              if (!plan.ok) return { ...result, reason: plan.reason }
              const granted = !!owner && grants.matches(plan.signature, plan.fingerprint, { sessionId, folder: { folderId: owner.root.folderId, identity: owner.root.identity } })
              return { ...result, run: { signature: plan.signature, fingerprint: plan.fingerprint }, granted, verified: plan.routine }
            }
            if (result.class !== 'G1') return result
            // Permisos 2.3: local Git that records work runs unattended only when the repository, the real paths and the staged index pass their own checks.
            const executable = resolveGitExecutable()
            const problem = !result.git || !executable ? 'Git local combinado con otros comandos o sin Git verificable.'
              : await gitLocalProblem(result.git, result.effects.map(effect => effect.path), { protection, cwd: files.cwd, executable, hooks, ...(signal ? { signal } : {}), roots: operationScope.roots, reserved: operationScope.reserved })
            return problem ? { class: 'U', effects: [], reason: problem, downgraded: true } : result
            }
            return saveable(await classified())
          } }, destination: contextDestination(scopes, sessionId, stillActive, allowUnmarked) }
      } catch (error) {
        if (sessions.get(sessionId) === token) sessions.delete(sessionId)
        throw error
      }
    },
    revokeFolder(folderId: string) { grants.revokeFolder(folderId); processes.revokeFolder(folderId) },
    invalidateWorkspace(workspaceId: string) { grants.invalidateWorkspace(workspaceId); processes.invalidateWorkspace(workspaceId) },
    /** Explicit grants (2.4). Exposed to Main only, for the future interface that lets the user choose a wider scope; it is not reachable from the renderer or the model. */
    grants,
    /** E4.4.7: whether a command CAS started is still running inside a directory. */
    busy: (directory: string) => processes.busy(directory),
    /** The workspace a session was prepared for, so an explicit grant can be tied to it (2.7). */
    workspaceOf: (sessionId: string) => sessionWorkspace.get(sessionId),
    async closeSession(sessionId: string) {
      if (closingSessions.has(sessionId)) throw new Error('La sesión ya está cerrando.')
      closingSessions.add(sessionId)
      sessions.delete(sessionId)
      sessionWorkspace.delete(sessionId)
      grants.closeSession(sessionId)
      classifier.close(sessionId)
      try { await processes.closeSession(sessionId) }
      finally { closingSessions.delete(sessionId) }
    },
    async shutdown() {
      closing = true
      sessions.clear()
      classifier.shutdown()
      grants.clear()
      await processes.shutdown()
    },
  }
}
