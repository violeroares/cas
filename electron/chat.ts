import { createAgentSession, createExtensionRuntime, SessionManager, SettingsManager, type AgentSession } from '@earendil-works/pi-coding-agent'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { mkdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ActiveExecutionPhase, ChatDelta, ChatReply, ChatRequest } from '../src/chat-contract'
import type { Repositories } from './repositories'
import { validChatRequest } from './chat-ipc'
import { attachmentManifests, beginRetry, chatBranches, finishRetry, messageText, recoverRetry } from './chat-branches'
import { AttachmentError, attachmentInput, chatAttachmentsEntry, modelRoute, prepareChatAttachments, type AttachmentManifest } from './chat-attachments'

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
  // Display-only measurements. Pi remains the source of message content and branch order.
  const timings = new Map<string, Map<string, ReadonlyMap<number, number>>>()
  const messagesFor = (manager: SessionManager) => chatBranches(manager, timings.get(manager.getSessionId())).messages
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
      const text = request.action === 'send' ? request.text.trim() : ''
      const uploads = request.action === 'send' && request.uploads?.length
        ? await prepareChatAttachments(text, request.uploads, resolution.model, run.controller.signal) : undefined
      manager = await managerFor(request.id, request.action === 'send')
      if (!manager) return { error: 'No se encontró la sesión de Pi.' }
      recoverRetry(manager)
      const route = modelRoute(resolution.model)
      const user = request.action === 'retry' ? chatBranches(manager).userFor(request.response) : undefined
      if (request.action === 'retry' && !user) return { error: 'La respuesta ya no está en la rama activa.' }
      const manifests = attachmentManifests(manager)
      for (const entry of manager.getBranch(user)) {
        if (entry.type !== 'message' || entry.message.role !== 'user') continue
        const { content } = entry.message
        const hasImages = typeof content !== 'string' && content.some(block => block.type === 'image')
        const origin = manifests.get(entry.id)
        if ((origin && origin.route !== route) || (hasImages && !origin)) {
          return { error: 'Esta conversación tiene adjuntos que no se reenviarán a otro proveedor o endpoint. Iniciá un Chat nuevo.' }
        }
        if (hasImages && !resolution.model.input.includes('image')) {
          return { error: 'El modelo seleccionado no admite las imágenes de esta conversación.' }
        }
      }
      if (request.action === 'retry') {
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
        return { ...result, messages: manager ? messagesFor(manager) : [] }
      }
      const settingsManager = SettingsManager.inMemory()
      settingsManager.setRetryEnabled(false)
      settingsManager.setCompactionEnabled(false)
      settingsManager.setCacheWarmingMode('off')
      if (uploads?.images.length) settingsManager.setImageAutoResize(false)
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
      let phase: ActiveExecutionPhase = 'initializing'
      const setPhase = (next: ActiveExecutionPhase) => {
        if (phase === next) return
        phase = next
        sendDelta({ id: request.id, kind: 'phase', phase })
      }
      const runningTools = new Set<string>()
      const thinkingStarts = new Map<number, number>()
      const lastThinkingDelta = new Map<number, number>()
      const reasoningBeforeOutput = new Set<number>()
      let thinkingDurations = new Map<number, number>()
      const pauseThinking = () => {
        for (const [index, start] of thinkingStarts) {
          const last = lastThinkingDelta.get(index)
          if (last === undefined || reasoningBeforeOutput.has(index)) continue
          reasoningBeforeOutput.add(index)
          sendDelta({ id: request.id, kind: 'reasoning-paused', index, durationMs: Math.round(last - start) })
        }
      }
      const endThinking = (index: number, now: number) => {
        const start = thinkingStarts.get(index)
        if (start === undefined) return undefined
        thinkingStarts.delete(index)
        const duration = Math.round((reasoningBeforeOutput.has(index) ? lastThinkingDelta.get(index) ?? now : now) - start)
        thinkingDurations.set(index, duration)
        return duration
      }
      unsubscribe = session.subscribe(event => {
        if (event.type === 'turn_end' && thinkingDurations.size) {
          const entry = manager?.getBranch().reverse().find(node => node.type === 'message' && node.message.role === 'assistant')
          if (entry) {
            const entries = timings.get(request.id) ?? new Map()
            entries.set(entry.id, thinkingDurations)
            timings.set(request.id, entries)
          }
        }
        if (event.type === 'message_end' && event.message.role === 'assistant') {
          const now = performance.now()
          for (const index of thinkingStarts.keys()) endThinking(index, now)
          providerMessage = event.message.stopReason === 'error' ? event.message.errorMessage ?? '' : undefined
          outputLimit = event.message.stopReason === 'length'
          receivedText = !!messageText(event.message.content).trim()
        }
        if (run.controller.signal.aborted) return
        if (event.type === 'turn_start') setPhase('connecting')
        if (event.type === 'message_start' && event.message.role === 'assistant') {
          thinkingStarts.clear()
          lastThinkingDelta.clear()
          reasoningBeforeOutput.clear()
          thinkingDurations = new Map()
          sendDelta({ id: request.id, kind: 'assistant' })
          setPhase('waiting')
        }
        if (event.type === 'tool_execution_start' && session.getActiveToolNames().includes(event.toolName)) {
          runningTools.add(event.toolCallId)
          setPhase('tools')
        }
        if (event.type === 'tool_execution_end' && runningTools.delete(event.toolCallId) && !runningTools.size) setPhase('waiting')
        if (event.type === 'message_update') {
          const update = event.assistantMessageEvent
          switch (update.type) {
            case 'thinking_start':
              thinkingStarts.set(update.contentIndex, performance.now())
              break
            case 'thinking_delta': {
              const block = update.partial.content[update.contentIndex]
              if (!update.delta || (block?.type === 'thinking' && block.redacted)) break
              const now = performance.now()
              if (!thinkingStarts.has(update.contentIndex)) thinkingStarts.set(update.contentIndex, now)
              lastThinkingDelta.set(update.contentIndex, now)
              reasoningBeforeOutput.delete(update.contentIndex)
              setPhase('reasoning')
              sendDelta({ id: request.id, kind: 'reasoning', index: update.contentIndex, text: update.delta })
              break
            }
            case 'thinking_end': {
              const durationMs = endThinking(update.contentIndex, performance.now())
              const block = update.partial.content[update.contentIndex]
              if (block?.type === 'thinking' && !block.redacted) {
                sendDelta({ id: request.id, kind: 'block-end',
                  block: { kind: 'reasoning', index: update.contentIndex, text: update.content, durationMs } })
              }
              if (phase === 'reasoning') setPhase('waiting')
              break
            }
            case 'text_start': pauseThinking(); setPhase('responding'); break
            case 'text_delta':
              if (phase === 'reasoning') pauseThinking()
              setPhase('responding')
              sendDelta({ id: request.id, kind: 'text', index: update.contentIndex, text: update.delta })
              break
            case 'text_end':
              sendDelta({ id: request.id, kind: 'block-end', block: { kind: 'text', index: update.contentIndex, text: update.content } })
              break
            case 'toolcall_start':
              pauseThinking()
              if (phase === 'reasoning') setPhase('waiting')
              break
          }
        }
        if (event.type === 'agent_settled' && phase === 'reasoning') setPhase('waiting')
      })
      run.controller.signal.throwIfAborted()
      if (request.action === 'retry') await session.agent.continue()
      else {
        if (uploads) {
          const manifest: AttachmentManifest = {
            input: attachmentInput(uploads.text, uploads.images.length), route, textLength: text.length, files: uploads.files,
          }
          manager.appendCustomEntry(chatAttachmentsEntry, manifest)
        }
        await session.prompt(uploads?.text ?? text, { expandPromptTemplates: false, images: uploads?.images })
      }
      if (run.controller.signal.aborted) return complete(stopped())
      if (providerMessage !== undefined) return complete({ error: generationError(providerMessage) })
      if (outputLimit) return complete({ error: 'La respuesta alcanzó el límite de salida del modelo.' })
      if (!receivedText) return complete({ error: 'El modelo no devolvió texto.' })
      return complete({}, true)
    } catch (error) {
      if (manager && retryEntry && previousLeaf) finishRetry(manager, previousLeaf)
      return { ...(run.controller.signal.aborted ? stopped() : { error: error instanceof AttachmentError ? error.message : generationError(error) }),
        ...(manager ? { messages: messagesFor(manager) } : {}) }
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
          return { messages: manager ? messagesFor(manager) : [] }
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
          return { messages: messagesFor(manager) }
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
