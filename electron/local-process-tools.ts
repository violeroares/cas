import { unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createPowerShellTool } from '@earendil-works/pi-coding-agent'
import type { WorkspaceFolderScope } from './workspaces'
import { jobPowerShellOperations, UnconfirmedExecution } from './windows-job-execution'
import { outputRedactor, redactText, toolEnvironment, type ExecutionProtection } from './execution-protection'

/** Seconds a command may run when the model does not ask for another limit. Long builds and test suites are legitimate; a command that never ends is still cut. */
const DEFAULT_COMMAND_TIMEOUT = 900

type PowerShellTool = ReturnType<typeof createPowerShellTool>
type Command = Parameters<PowerShellTool['execute']>[1]
type Update = NonNullable<Parameters<PowerShellTool['execute']>[3]>
type Result = Awaited<ReturnType<PowerShellTool['execute']>>

interface RunningCommand {
  scopes: readonly WorkspaceFolderScope[]
  controller: AbortController
  done: Promise<unknown>
}

/** Main-only supervision of Pi's native Windows PowerShell backend. No agent or IPC registration. */
export function localProcessSupervisor(protection: ExecutionProtection) {
  const running = new Map<string, RunningCommand>()
  const outputFiles = new Map<string, Set<string>>()
  const sessionTools = new Map<string, symbol>()
  let shuttingDown = false

  function rememberOutput(sessionId: string, details: unknown) {
    const file = (details as { fullOutputPath?: unknown } | undefined)?.fullOutputPath
    if (typeof file !== 'string' || path.dirname(file) !== tmpdir() || !/^pi-powershell-[0-9a-f]{16}\.log$/.test(path.basename(file))) return
    const files = outputFiles.get(sessionId) ?? new Set<string>()
    files.add(file)
    outputFiles.set(sessionId, files)
  }

  function cancel(sessionId: string, reason = 'Command aborted') {
    running.get(sessionId)?.controller.abort(new Error(reason))
  }

  async function removeOutputs(sessionId: string) {
    const files = outputFiles.get(sessionId)
    if (!files) return
    for (const file of files) {
      try { await unlink(file) }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      files.delete(file)
    }
    outputFiles.delete(sessionId)
  }

  /** Calls CAS cut short (stop, revoked trust, closing) or whose processes ended without reporting: their result is not confirmed. */
  const interrupted = new Set<string>()
  function createTool(sessionId: string, scopes: readonly WorkspaceFolderScope[]): PowerShellTool {
    if (process.platform !== 'win32' || !scopes.length) throw new Error('PowerShell local no disponible sin carpetas autorizadas.')
    if (shuttingDown || running.has(sessionId)) throw new Error('Ya hay una ejecución activa o el supervisor está cerrando.')
    const bound = Object.freeze([...scopes])
    for (const scope of bound) protection.assertPath(scope.root.path)
    const token = Symbol(sessionId)
    sessionTools.set(sessionId, token)
    const cwd = bound[0].root.path
    const tool = createPowerShellTool(cwd, { exposeSessionEnvironment: false })
    // CAS adds one argument for the authorization card: what the command is for, in the model's words. Pi ignores it when running.
    const parameters = { ...tool.parameters, properties: { ...tool.parameters.properties,
      description: { type: 'string', description: 'Short description, in the language of the user, of what this command does. Shown to the user when asking for authorization.' } } } as typeof tool.parameters
    return { ...tool, parameters, async execute(id: string, args: Command, signal?: AbortSignal, onUpdate?: Update): Promise<Result> {
      if (shuttingDown || running.has(sessionId)) throw new Error('Ya hay una ejecución activa o el supervisor está cerrando.')
      if (sessionTools.get(sessionId) !== token) throw new Error('La sesión de ejecución dejó de estar vigente.')
      if (signal?.aborted) throw new Error('Command aborted')
      const controller = new AbortController()
      const abort = () => controller.abort(new Error('Command aborted'))
      const verify = async () => {
        controller.signal.throwIfAborted()
        await Promise.all(bound.map(scope => scope.verify()))
        for (const scope of bound) protection.assertPath(scope.root.path)
        controller.signal.throwIfAborted()
      }
      signal?.addEventListener('abort', abort, { once: true })
      let timer: ReturnType<typeof setInterval> | undefined
      let checking: Promise<void> | undefined
      let secrets: readonly string[] = []
      const execution = createPowerShellTool(cwd, {
        exposeSessionEnvironment: false,
        spawnHook: context => ({ ...context, cwd, env: toolEnvironment(process.env, protection) }),
        operations: { async exec(command, directory, options) {
          await verify()
          // Recheck the bound identities periodically while Pi owns the process. Explicit revocation also aborts synchronously.
          timer = setInterval(() => {
            if (!checking && !controller.signal.aborted) checking = verify().catch(() => {
              controller.abort(new Error('El alcance de confianza dejó de estar vigente.'))
            }).finally(() => { checking = undefined })
          }, 500)
          const output = outputRedactor(secrets, options.onData)
          try { return await jobPowerShellOperations.exec(command, directory, { ...options, onData: output.append }) }
          catch (error) {
            if (error instanceof UnconfirmedExecution) interrupted.add(id)
            throw new Error(redactText(error instanceof Error ? error.message : String(error), secrets))
          }
          finally { if (!controller.signal.aborted) output.finish() }
        } },
      })
      const done = (async () => {
        try {
          secrets = await protection.secrets().catch(() => { throw new Error('No se pudo preparar la protección de credenciales.') })
          controller.signal.throwIfAborted()
          const result = await execution.execute(id, { ...args, timeout: args.timeout ?? DEFAULT_COMMAND_TIMEOUT }, controller.signal, update => {
            rememberOutput(sessionId, update.details)
            if (!controller.signal.aborted) onUpdate?.(update)
          })
          rememberOutput(sessionId, result.details)
          controller.signal.throwIfAborted()
          return result
        } catch (error) {
          if (controller.signal.aborted) {
            interrupted.add(id)
            // Pi's error carries what the command had printed: it stays in Pi's session as the result of the call.
            const printed = redactText(error instanceof Error ? error.message : '', secrets)
            const reason = controller.signal.reason as Error
            if (printed === 'Command aborted' || !printed.endsWith('Command aborted')) throw reason
            throw new Error(reason.message === 'Command aborted' ? printed : printed + '\n\n' + reason.message)
          }
          throw new Error(redactText(error instanceof Error ? error.message : String(error), secrets))
        } finally {
          clearInterval(timer)
          await checking
          signal?.removeEventListener('abort', abort)
          running.delete(sessionId)
        }
      })()
      running.set(sessionId, { scopes: bound, controller, done })
      return done
    } }
  }

  async function drain(commands: RunningCommand[]) {
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.allSettled(commands.map(command => command.done)),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('Pi no confirmó la finalización de todos los comandos.')), 10000) }),
      ])
    } finally { clearTimeout(timeout) }
  }

  return {
    createTool,
    wasInterrupted: (id: string) => interrupted.delete(id),
    /** E4.4.7: a command CAS started is still using that directory. Its Job Object ends every descendant before it leaves this list. */
    busy: (directory: string) => [...running.values()].some(command => command.scopes.some(scope => {
      const relative = path.relative(directory, scope.root.path)
      return !relative.startsWith('..') && !path.isAbsolute(relative)
    })),
    cancel,
    activeCount: () => running.size,
    revokeFolder(folderId: string) {
      for (const [id, command] of running) if (command.scopes.some(scope => scope.root.folderId === folderId)) cancel(id, 'La confianza de la carpeta fue revocada.')
    },
    invalidateWorkspace(workspaceId: string) {
      for (const [id, command] of running) if (command.scopes.some(scope => scope.workspaceId === workspaceId)) cancel(id, 'El vínculo del entorno dejó de estar vigente.')
    },
    async closeSession(sessionId: string) {
      sessionTools.delete(sessionId)
      const command = running.get(sessionId)
      cancel(sessionId)
      if (command) await drain([command])
      await removeOutputs(sessionId)
    },
    async shutdown() {
      shuttingDown = true
      sessionTools.clear()
      const commands = [...running.values()]
      for (const id of running.keys()) cancel(id)
      await drain(commands)
      for (const id of outputFiles.keys()) await removeOutputs(id)
    },
  }
}
