import { createAgentSession, createExtensionRuntime, SessionManager, SettingsManager, type AgentSession } from '@earendil-works/pi-coding-agent'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { mkdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ChatDelta, ChatReply, ChatRequest } from '../src/chat-contract'
import type { Repositories } from './repositories'
import { validChatRequest } from './chat-ipc'
import { beginRetry, chatBranches, finishRetry, messageText, recoverRetry } from './chat-branches'

type ModelResolver = Awaited<ReturnType<typeof import('./catalog').createCatalog>>['chatModel']
type Run = { id: string; controller: AbortController; promise?: Promise<ChatReply>; session?: AgentSession }

/** Show bounded, user-facing diagnostics. Provider errors can contain tokens or response bodies. */
function generationError(error: unknown): string {
  const hint = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|invalid api key|authenticat|credential|expired token/i.test(hint)) {
    return 'El proveedor rechazó la autenticación. Revisá sus credenciales en Configuración.'
  }
  if (/\b(429|402)\b|rate.limit|quota|insufficient.quota|overloaded|billing|credit/i.test(hint)) {
    return 'El proveedor alcanzó un límite de uso o de cuota. Revisá tu plan o volvé a intentar más tarde.'
  }
  if (/\b404\b|model.not.found|unknown model/i.test(hint)) return 'El proveedor no encontró el modelo. Actualizá el catálogo.'
  if (/\b(502|503|504)\b|fetch failed|connection|network|ECONN|ENOTFOUND|timeout/i.test(hint)) {
    return 'No se pudo comunicar con el proveedor. Revisá la conexión y volvé a intentar.'
  }
  if (/context.length|context.window|maximum context|too many tokens/i.test(hint)) {
    return 'El mensaje supera el contexto disponible para este modelo.'
  }
  return 'El proveedor no pudo completar la respuesta.'
}

export function chatService(
  profile: string, repo: Repositories, resolveModel: ModelResolver, sendDelta: (delta: ChatDelta) => void,
) {
  const root = path.join(profile, 'pi-cas-v1', 'chat')
  const directory = path.join(root, 'sessions')
  let active: Run | undefined

  async function managerFor(id: string, create: boolean) {
    const filename = repo.chatFile(id)
    if (filename) {
      if (filename !== path.basename(filename) || !filename.endsWith('_' + id + '.jsonl')) throw new Error('Invalid session reference')
      const file = path.join(directory, filename)
      const entry = await stat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return undefined
      })
      if (entry) {
        const [actual, dir] = await Promise.all([realpath(file), realpath(directory)])
        if (!entry.isFile() || path.dirname(actual) !== dir || path.basename(actual) !== filename) throw new Error('Invalid session location')
        const manager = SessionManager.open(actual, directory, root)
        if (manager.getSessionId() !== id) throw new Error('Invalid session identity')
        return manager
      }
    }
    if (!create) return undefined
    await mkdir(directory, { recursive: true })
    const manager = SessionManager.create(root, directory, { id })
    const file = manager.getSessionFile()
    if (!file) throw new Error('Missing session file')
    repo.setChatFile(id, path.basename(file))
    return manager
  }

  async function generate(request: Extract<ChatRequest, { action: 'send' | 'retry' }>, run: Run): Promise<ChatReply> {
    let manager: SessionManager | undefined
    let unsubscribe: (() => void) | undefined
    let timedOut = false
    let providerMessage: string | undefined
    let outputLimit = false
    let receivedText = false
    let previousLeaf: string | undefined
    let retryEntry: string | undefined
    const cancel = () => { void run.session?.abort().catch(() => {}) }
    run.controller.signal.addEventListener('abort', cancel, { once: true })
    const timeout = setTimeout(() => { timedOut = true; run.controller.abort() }, 180_000)
    const stopped = () => timedOut
      ? { error: 'El proveedor tardó demasiado en responder.' }
      : { cancelled: true }
    try {
      const resolution = await resolveModel(request.model, request.effort, run.controller.signal)
      run.controller.signal.throwIfAborted()
      if (!resolution.model || !resolution.runtime) return { error: resolution.error ?? 'El modelo no está disponible.' }
      manager = await managerFor(request.id, request.action === 'send')
      if (!manager) return { error: 'No se encontró la sesión de Pi.' }
      recoverRetry(manager)
      if (request.action === 'retry') {
        const user = chatBranches(manager).userFor(request.response)
        previousLeaf = manager.getLeafId() ?? undefined
        if (!user || !previousLeaf) return { error: 'La respuesta ya no está en la rama activa.' }
        retryEntry = beginRetry(manager, user, previousLeaf)
      }
      const complete = (result: ChatReply, success = false): ChatReply => {
        if (manager && retryEntry && previousLeaf) {
          const leaf = success ? manager.getLeafId() : previousLeaf
          if (!leaf) throw new Error('Missing Pi branch')
          finishRetry(manager, leaf, success ? retryEntry : undefined)
          retryEntry = undefined
        }
        return { ...result, messages: manager ? chatBranches(manager).messages : [] }
      }
      const settingsManager = SettingsManager.inMemory()
      settingsManager.setRetryEnabled(false)
      settingsManager.setCompactionEnabled(false)
      settingsManager.setCacheWarmingMode('off')
      const empty = () => ({ diagnostics: [], skills: [], prompts: [], themes: [] })
      const extensions = { extensions: [], errors: [], runtime: createExtensionRuntime() }
      const { session } = await createAgentSession({
        cwd: root, agentDir: root, sessionManager: manager, settingsManager,
        modelRuntime: resolution.runtime as ModelRuntime, model: resolution.model, thinkingLevel: resolution.level,
        noTools: 'all', tools: [],
        resourceLoader: {
          getExtensions: () => extensions,
          getSkills: empty, getPrompts: empty, getThemes: empty, getAgentsFiles: () => ({ agentsFiles: [] }),
          getSystemPrompt: () => 'You are a helpful chat assistant.',
          getSystemPromptSource: () => undefined, getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
          extendResources: () => {}, reload: async () => {},
        },
      })
      run.session = session
      if (session.getActiveToolNames().length) throw new Error('Unexpected Chat tools')
      // Record an explicit selection when an existing session changes model.
      const selection = manager.buildSessionContext()
      if (selection.thinkingLevel !== session.thinkingLevel) manager.appendThinkingLevelChange(session.thinkingLevel)
      if (selection.model?.provider !== resolution.model.provider || selection.model?.modelId !== resolution.model.id) {
        manager.appendModelChange(resolution.model.provider, resolution.model.id)
      }
      unsubscribe = session.subscribe(event => {
        if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta' && !run.controller.signal.aborted) {
          sendDelta({ id: request.id, text: event.assistantMessageEvent.delta })
        }
        if (event.type === 'message_end' && event.message.role === 'assistant') {
          providerMessage = event.message.stopReason === 'error' ? event.message.errorMessage ?? '' : undefined
          outputLimit = event.message.stopReason === 'length'
          receivedText = !!messageText(event.message.content).trim()
        }
      })
      run.controller.signal.throwIfAborted()
      if (request.action === 'retry') await session.agent.continue()
      else await session.prompt(request.text.trim(), { expandPromptTemplates: false })
      if (run.controller.signal.aborted) return complete(stopped())
      if (providerMessage !== undefined) return complete({ error: generationError(providerMessage) })
      if (outputLimit) return complete({ error: 'La respuesta alcanzó el límite de salida del modelo.' })
      if (!receivedText) return complete({ error: 'El modelo no devolvió texto.' })
      return complete({}, true)
    } catch (error) {
      if (manager && retryEntry && previousLeaf) finishRetry(manager, previousLeaf)
      return { ...(run.controller.signal.aborted ? stopped() : { error: generationError(error) }),
        ...(manager ? { messages: chatBranches(manager).messages } : {}) }
    } finally {
      clearTimeout(timeout)
      unsubscribe?.()
      run.controller.signal.removeEventListener('abort', cancel)
      try { run.session?.dispose() } finally { if (active === run) active = undefined }
    }
  }

  return {
    async request(value: unknown): Promise<ChatReply> {
      if (!validChatRequest(value)) return { error: 'Solicitud de Chat inválida.' }
      if (value.action === 'read') {
        if (active?.id === value.id) return { error: 'Esperá a que termine la respuesta.' }
        try {
          const manager = await managerFor(value.id, false)
          if (manager) recoverRetry(manager, false)
          return { messages: manager ? chatBranches(manager).messages : [] }
        } catch { return { error: 'No se pudo leer la sesión de Pi.' } }
      }
      if (value.action === 'stop') {
        if (active?.id === value.id) active.controller.abort()
        return {}
      }
      if (active) return { error: 'Ya hay una respuesta en curso. Esperá a que termine o detenela.' }
      const run: Run = { id: value.id, controller: new AbortController() }
      active = run
      run.promise = value.action === 'select' ? (async () => {
        try {
          const manager = await managerFor(value.id, false)
          if (manager) recoverRetry(manager)
          if (!manager || run.controller.signal.aborted || !chatBranches(manager).select(value.response, value.target)) {
            return { error: 'La respuesta alternativa ya no está disponible.' }
          }
          return { messages: chatBranches(manager).messages }
        } catch { return { error: 'No se pudo cambiar la rama de Pi.' } }
        finally { if (active === run) active = undefined }
      })() : generate(value, run)
      return run.promise
    },
    async stop() {
      const run = active
      run?.controller.abort()
      await run?.promise
    },
  }
}
