import { todoTool } from './todo-tool'
import { idleWatchdog } from './idle-watchdog'
import { createAgentSession, createExtensionRuntime, SessionManager, SettingsManager, type AgentSession } from '@earendil-works/pi-coding-agent'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { mkdir, realpath, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { chatTitles } from './chat-titles'
import { hasProtectedContext } from './context-destination'
import type { localExecutionService } from './local-execution'
import type { ActiveExecutionPhase, AgentKind, ApprovalDecision, ChatDelta, CodePermissionMode, ChatReply, ChatRequest, CodeScope } from '../src/chat-contract'
import type { Repositories } from './repositories'
import { decidePowerShell, PLAN_BLOCK_REASON } from './permission-policy'
import { branchGuard } from './branch-guard'
import { validChatRequest } from './chat-ipc'
import { setTimeout as delay } from 'node:timers/promises'
import { contextProgress } from './context-progress'
import { contextSnapshot, readContext, saveContext } from './context-record'
import { toolInput, toolOutcome, type ToolStatus } from '../src/execution-model'
import { askingEntry, beginRun, endRun, markCall, runRecords, saveTurn, sessionStats, thinkingDurations as savedThinking, toolRecords } from './execution-record'
import { partialOutputs, piTruncated, toolResultOf } from './tool-output'
import { redactText } from './execution-protection'
import { MAX_COPY_CHARS, newContent } from '../src/file-change'
import { beginTrackedRun, endOperation, operations, prepareRecovery, resolveOperations, sameTargets, skipOperations, startOperation, unresolved, type Operation } from './effect-journal'
import { attachmentManifests, beginRetry, chatBranches, deniedOperationEntry, worktreeNoticeEntry, finishRetry, messageText, recoverRetry, unansweredUser } from './chat-branches'
import { AttachmentError, attachmentInput, chatAttachmentsEntry, modelRoute, prepareChatAttachments, type AttachmentManifest } from './chat-attachments'

type ModelResolver = Awaited<ReturnType<typeof import('./catalog').createCatalog>>['chatModel']
type Run = { workspaceId?: string; approval?: { token: string; tool: string; always?: 'edits' | 'project'; automatic: boolean; finish: (decision: ApprovalDecision) => void; reevaluate: () => Promise<void> }; setMode?: (mode: CodePermissionMode) => void; roots?: string[]; id: string; controller: AbortController; promise?: Promise<ChatReply>; session?: AgentSession; manager?: SessionManager; persisted?: () => boolean | undefined }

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

/** How long a failed command waits before its result is taken as confirmed. */
const FAILURE_CONFIRM_MS = 1500

/** E4.4.7: what a Code session with a worktree needs before it runs. */
export interface SessionWorktree {
  /** Gives the session a directory again if it was released or lost. */
  recover(conversationId: string): Promise<unknown>
  /** A change of directory that the agent and the user have not been told about. */
  notice(conversationId: string): string | null | undefined
  noticed(conversationId: string): void
  /** Directories the session ran in before, and the current one. */
  moved(conversationId: string): { from: string[]; to: string } | undefined
}
function relocated(targets: string[], moved: { from: string[]; to: string } | undefined): string[] {
  if (!moved) return targets
  const windows = process.platform === 'win32'
  return targets.map(target => moved.from.reduce((value, from) => value
    .replaceAll(from, moved.to).replaceAll(windows ? from.toLowerCase() : from, windows ? moved.to.toLowerCase() : moved.to), target))
}

export function chatService(
  profile: string, repo: Repositories, resolveModel: ModelResolver, sendDelta: (delta: ChatDelta) => void,
  execution?: { /** The directory of a session that has no folder: created the first time and the same afterwards. */
    sessionFolder?: (id: string) => Promise<string>; prepare: (id: string, folders: string[], workspaceId?: string) => ReturnType<ReturnType<typeof localExecutionService>['prepare']>; closeSession: (id: string) => Promise<void>
    /** Code only: creates and links the session's worktree (or confirms it exists) before the agent runs. Fails with a user-facing message. */
    ensureWorktree?: (input: { conversationId: string; folderIds: string[]; workspaceId?: string; baseRef: string; hasHistory: boolean; signal: AbortSignal }) => Promise<unknown>
    worktree?: SessionWorktree
    /** E5.1.3: the credentials to strip from what a tool printed before the interface sees it. */
    secrets?: () => Promise<readonly string[]> },
  kind: AgentKind = 'chat',
) {
  const root = path.join(profile, 'pi-cas-v1', kind)
  const directory = path.join(root, 'sessions')
  const mutationSince = (manager: SessionManager, user: string) => {
    const open = new Set(unresolved(manager).map(operation => operation.entryId))
    const descendants = new Set([user])
    for (const entry of manager.getEntries()) {
      if (!entry.parentId || !descendants.has(entry.parentId)) continue
      descendants.add(entry.id)
      if (open.has(entry.id)) return true
      if (entry.type === 'message' && entry.message.role === 'toolResult' && ['write', 'edit', 'powershell'].includes(entry.message.toolName)) return true
    }
    return false
  }
  /** A write, an edit or a command was asked for under this message, whether or not a result came back: its effects cannot be ruled out. */
  const attemptedSince = (manager: SessionManager, user: string) => {
    const descendants = new Set([user])
    for (const entry of manager.getEntries()) {
      if (!entry.parentId || !descendants.has(entry.parentId)) continue
      descendants.add(entry.id)
      if (entry.type === 'message' && entry.message.role === 'assistant' && entry.message.content.some(block => block.type === 'toolCall' && ['write', 'edit', 'powershell'].includes(block.name))) return true
    }
    return false
  }
  /** Retrying a turn without an answer repeats it with the original tools, so it is allowed only when nothing could have changed. */
  const harmlessRetry = (manager: SessionManager, user: string) => !mutationSince(manager, user) && !attemptedSince(manager, user) && unresolved(manager).length === 0
  const messagesFor = (manager: SessionManager) => {
    const branches = chatBranches(manager, savedThinking(manager), toolRecords(manager))
    return kind === 'chat' ? branches.messages : branches.messages.map(message => {
      const user = message.id && branches.userFor(message.id)
      if (user) return mutationSince(manager, user) ? { ...message, retryable: false } : message
      return message.role === 'user' && message.id && unansweredUser(manager, message.id) && !harmlessRetry(manager, message.id) ? { ...message, retryable: false } : message
    })
  }
  const historyFor = (manager: SessionManager) => {
    const runs = runRecords(manager)
    const context = kind === 'code' ? readContext(manager) : undefined
    // The panel that shows these two is Code's.
    const stats = kind === 'code' ? sessionStats(manager) : undefined
    return { messages: messagesFor(manager), ...(runs.length ? { runs } : {}), ...(context ? { context } : {}), ...(stats ? { stats } : {}) }
  }
  let active: Run | undefined
  const held = new Set<string>()

  async function managerFor(id: string, create: boolean) {
    const conversationKind = repo.conversationKind(id)
    if (conversationKind && conversationKind !== kind) throw new Error('Invalid session mode')
    const filename = repo.chatFile(id)
    if (filename) {
      if (filename !== path.basename(filename) || !filename.endsWith('_' + id + '.jsonl')) throw new Error('Invalid session reference')
      const file = path.join(directory, filename)
      const other = path.join(profile, 'pi-cas-v1', kind === 'chat' ? 'code' : 'chat', 'sessions', filename)
      if (await stat(other).then(() => true, (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return false; throw error })) throw new Error('Invalid session mode')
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

  const titles = chatTitles(repo, managerFor, id => active?.id === id, (id, title) => sendDelta({ id, kind: 'title', ...title }))

  async function generate(request: Extract<ChatRequest, { action: 'send' | 'retry' }>, run: Run): Promise<ChatReply> {
    let manager: SessionManager | undefined
    let prepared: Awaited<ReturnType<NonNullable<typeof execution>['prepare']>> | undefined
    let unsubscribe: (() => void) | undefined
    /** E4.4.6: operations the model asked for in this run, and those that started or were refused. */
    const asked = new Set<string>(), started = new Set<string>(), blocked = new Set<string>()
    /** After a stop, what never started is recorded as such before the transcript is read back. */
    // E5.1.3: the calls of the latest answer, by id, which is only unique inside it.
    const pending = new Set<string>(), ran = new Set<string>(), userDenied = new Set<string>(), ruled = new Set<string>()
    const callBlocks = new Map<string, { index: number; entry: string }>()
    let content: ReadonlyArray<{ type: string; id?: string }> = []
    let outputs: ReturnType<typeof partialOutputs> | undefined
    const markSkipped = () => {
      if (!manager || !run.controller.signal.aborted) return
      for (const id of pending) {
        const entry = !ran.has(id) && !ruled.has(id) && !userDenied.has(id) ? askingEntry(manager, id) : undefined
        if (entry) markCall(manager, entry, id, 'not-run')
      }
      pending.clear()
      if (kind !== 'code') return
      skipOperations(manager, [...asked].filter(id => !started.has(id) && !blocked.has(id)))
      asked.clear()
    }
    let timedOut = false
    let providerMessage: string | undefined
    let outputLimit = false
    let receivedText = false
    let previousLeaf: string | undefined
    let retryEntry: string | undefined
    // E5.1.1: every event of this execution carries its identity, and nothing is sent once it is over.
    const runId = randomUUID(), startedAt = Date.now(), clock = performance.now()
    let over = false, tracked = false, turn = 0
    const emit = (delta: ChatDelta) => { if (!over) sendDelta({ ...delta, run: runId }) }
    let progress: ReturnType<typeof contextProgress> | undefined
    let capacityAsked = false
    let thinkingDurations = new Map<number, number>()
    const saveTimings = () => {
      if (!manager || !thinkingDurations.size) return
      const entry = [...manager.getBranch()].reverse().find(node => node.type === 'message' && node.message.role === 'assistant')
      if (entry) saveTurn(manager, entry.id, thinkingDurations)
      thinkingDurations = new Map()
    }
    const closeRun = (outcome: 'completed' | 'cancelled' | 'error') => {
      progress?.close()
      if (!manager || !tracked) return
      tracked = false
      saveTimings()
      endRun(manager, runId, outcome, Math.round(performance.now() - clock))
      // E5.1.8A: what the next request of this branch will carry, as Pi measures it.
      if (kind === 'code' && run.session) saveContext(manager, request.model, run.session.getContextUsage()?.tokens)
    }
    const cancel = () => { void run.session?.abort().catch(() => {}) }
    run.controller.signal.addEventListener('abort', cancel, { once: true })
    // Only a real stall ends a run: 180 s of silence from the provider. Tools, authorizations and preparation hold the timer instead of counting against it.
    const watchdog = idleWatchdog(180_000, () => { timedOut = true; run.controller.abort() })
    const stopped = () => timedOut
      ? { error: 'El proveedor tardó demasiado en responder.' }
      : { cancelled: true }
    try {
      emit({ id: request.id, kind: 'run', session: request.id, startedAt })
      const resolution = await resolveModel(request.model, request.effort, run.controller.signal)
      run.controller.signal.throwIfAborted()
      if (!resolution.model || !resolution.runtime) return { error: resolution.error ?? 'El modelo no está disponible.' }
      const text = request.action === 'send' ? request.text.trim() : ''
      const uploads = request.action === 'send' && request.uploads?.length
        ? await prepareChatAttachments(text, request.uploads, resolution.model, run.controller.signal) : undefined
      // Until the session is open, whether the message reached Pi cannot be told.
      run.persisted = () => undefined
      manager = await managerFor(request.id, request.action === 'send')
      if (!manager) { run.persisted = () => false; return { error: 'No se encontró la sesión de Pi.' } }
      run.manager = manager
      // The message counts as kept only if Pi holds a user entry it did not hold before this send.
      const known = new Set(manager.getEntries().map(entry => entry.id))
      const opened = manager
      run.persisted = () => opened.getEntries().some(entry => !known.has(entry.id) && entry.type === 'message' && entry.message.role === 'user')
      recoverRetry(manager)
      const route = modelRoute(resolution.model)
      const unanswered = request.action === 'retry' && request.user !== undefined
      const user = request.action !== 'retry' ? undefined
        : unanswered ? (unansweredUser(manager, request.user!) ? request.user : undefined) : chatBranches(manager).userFor(request.response!)
      if (kind === 'code' && user && (unanswered ? !harmlessRetry(manager, user) : mutationSince(manager, user))) return { error: 'Esta respuesta incluye cambios de archivos. Continuá con un nuevo mensaje.' }
      if (request.action === 'retry' && !user) return { error: unanswered ? 'El mensaje ya no está en la rama activa.' : 'La respuesta ya no está en la rama activa.' }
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
        closeRun(result.cancelled ? 'cancelled' : result.error ? 'error' : 'completed')
        if (manager && retryEntry && previousLeaf) {
          const leaf = success ? manager.getLeafId() : previousLeaf
          if (!leaf) throw new Error('Missing Pi branch')
          finishRetry(manager, leaf, success ? retryEntry : undefined)
          retryEntry = undefined
        }
        return { ...result, ...(manager ? historyFor(manager) : { messages: [] }) }
      }
      let folderIds = request.scope?.folderIds ?? []
      const workspaceId = kind === 'code' ? (request.scope as CodeScope | undefined)?.workspaceId : undefined
      // A Code session without a folder works in a directory of its own, so it has the same tools as any other. A model that cannot call tools gets none.
      if (kind === 'code' && !folderIds.length && !workspaceId && execution?.sessionFolder && !('modelTools' in resolution && resolution.modelTools === false)) {
        try { folderIds = [await execution.sessionFolder(request.id)] }
        catch (error) { return complete({ error: error instanceof Error ? error.message : 'No se pudo preparar la carpeta de la sesión.' }) }
      }
      const scoped = !!folderIds.length || !!workspaceId
      if (!scoped && hasProtectedContext(manager)) return complete({ error: 'Esta conversación contiene contexto de carpetas. Seleccioná nuevamente su alcance o iniciá un Chat nuevo.' })
      if (scoped) {
        if ('modelTools' in resolution && resolution.modelTools === false) return complete({ error: 'El modelo seleccionado no admite herramientas. Elegí un modelo compatible o quitá las carpetas antes de enviar.' })
        if (!execution) return complete({ error: 'El acceso a carpetas no está disponible.' })
        run.roots = folderIds
        run.workspaceId = workspaceId
        try {
          // E4.4.7: a released worktree is recovered before anything is prepared, never replaced by the original folder.
          if (kind === 'code' && execution.worktree) {
            watchdog.hold('prepare')
            try { await execution.worktree.recover(request.id) } finally { watchdog.release('prepare') }
          }
          const worktree = kind === 'code' && request.action === 'send' ? (request.scope as CodeScope | undefined)?.worktree : undefined
          if (worktree) {
            // E4.4.4: the worktree is created and linked before anything runs. A failure or a cancellation stops here; nothing falls back to the original folder.
            if (!execution.ensureWorktree) return complete({ error: 'Los worktrees no están disponibles.' })
            emit({ id: request.id, kind: 'phase', phase: 'preparing' })
            const hasHistory = manager.getBranch().some(entry => entry.type === 'message' && entry.message.role === 'user')
            watchdog.hold('prepare')
            try { await execution.ensureWorktree({ conversationId: request.id, folderIds, ...(workspaceId ? { workspaceId } : {}), baseRef: worktree.baseRef, hasHistory, signal: run.controller.signal }) } finally { watchdog.release('prepare') }
            if (run.controller.signal.aborted) return complete({ error: 'Preparación cancelada. El worktree se conservó y se reutilizará al enviar de nuevo.' })
            // The link exists now: the renderer refreshes the footer and Activity panel before anything runs or asks for authorization.
            emit({ id: request.id, kind: 'phase', phase: 'initializing' })
          }
          prepared = await execution.prepare(request.id, folderIds, workspaceId)
          run.roots = prepared.roots.map(root => root.folderId)
          await prepared.destination.authorizeSend(manager, resolution.model)
          const notice = kind === 'code' ? execution.worktree?.notice(request.id) : undefined
          if (notice) {
            // In the model's context before any tool runs; the new roots are also in this run's instructions.
            manager.appendCustomMessageEntry(worktreeNoticeEntry, notice, true)
            execution.worktree!.noticed(request.id)
          }
        } catch (error) {
          return complete({ error: error instanceof Error ? error.message : 'No se pudo autorizar el contexto de las carpetas.' })
        }
      }
      titles.defer(manager)
      if (request.action === 'send') titles.initialize(manager, text)
      const permissionMode = request.scope?.mode ?? 'Automático'
      const readTools = prepared ? [prepared.tools[0], prepared.tools[3], prepared.tools[4]] : []
      // Plan in Code: the read tools plus PowerShell, which the policy limits to verified reads (2.5).
      const localTools = prepared ? (kind === 'code' && (request.action !== 'retry' || unanswered) ? (permissionMode === 'Plan' ? [...readTools, prepared.tools[5]] : prepared.tools.slice(0, 6)) : readTools) : []
      const tools = kind === 'code' && !('modelTools' in resolution && resolution.modelTools === false) ? [...localTools, todoTool(manager)] : localTools
      const settingsManager = SettingsManager.inMemory()
      settingsManager.setRetryEnabled(false)
      settingsManager.setCompactionEnabled(false)
      settingsManager.setCacheWarmingMode('off')
      if (uploads?.images.length) settingsManager.setImageAutoResize(false)
      const empty = () => ({ diagnostics: [], skills: [], prompts: [], themes: [] })
      const extensions = { extensions: [], errors: [], runtime: createExtensionRuntime() }
      if (kind === 'code' && prepared) {
        // The model is told what really happened to interrupted operations before it continues, on whatever branch this turn goes.
        prepareRecovery(manager)
        beginTrackedRun(manager)
      }
      const { session } = await createAgentSession({
        cwd: prepared?.cwd ?? root, agentDir: root, sessionManager: manager, settingsManager,
        modelRuntime: resolution.runtime as ModelRuntime, model: resolution.model, thinkingLevel: resolution.level,
        noTools: 'all', tools: tools.map(tool => tool.name), customTools: tools,
        resourceLoader: {
          getExtensions: () => extensions,
          getSkills: empty, getPrompts: empty, getThemes: empty, getAgentsFiles: () => ({ agentsFiles: [] }),
          getSystemPrompt: () => kind === 'chat' ? 'You are a helpful chat assistant.' + (prepared ? '\nUse only the offered read-only tools when needed. Selected roots: ' + prepared.roots.map(item => item.path).join('\n') : '') : 'You are a programming agent.' + (!prepared ? '' : ' Use the provided native tools to inspect the selected workspace and implement requested changes. Do not claim a command or test ran when it did not. You can run Windows PowerShell commands with the powershell tool inside the authorized roots; read their output and continue working from the results. Git and worktree operations are not yet offered as dedicated tools. When asked to change branch use git switch. To commit, stage files with an explicit git add and then run one git commit -m with the message; use the identity Git already has and never change it. If Git refuses a branch change or a commit fails, do not try anything else: explain the reason to the user.') + (prepared ? '\nUse only the offered tools within these authorized roots: ' + prepared.roots.map(item => item.path).join('\n') : '\nNo local tools are available in this session: do not claim to inspect files or to run commands.') + (permissionMode === 'Plan' || (request.action === 'retry' && !unanswered) ? '\nInspect and propose a plan; do not modify files.' : ''),
          getSystemPromptSource: () => undefined, getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
          extendResources: () => {}, reload: async () => {},
        },
      })
      run.session = session
      if (kind === 'code') session.agent.toolExecution = 'sequential'
      if (session.getActiveToolNames().length !== tools.length || session.getActiveToolNames().some(name => !tools.some(tool => tool.name === name))) throw new Error('Unexpected Chat tools')
      /** True from a denial with a note until Pi delivers it to the model. */
      let redirected = false
      const targets = new Map<string, unknown>(), refusedCalls = new Set<string>()
      /** E4.4.6: what this run knows about each operation that can change something, by call id. */
      const inFlight = new Map<string, { targets: string[]; readonly: boolean; covers: string[] }>()
      const verifyFirst = new Set<string>()
      let inspected = false
      if (prepared) {
        const destination = prepared.destination
        const resolvedModel = resolution.model
        const nativeStream = session.agent.streamFunction
        session.agent.streamFunction = destination.guardStream(nativeStream)
        const nativeBefore = session.agent.beforeToolCall
        session.agent.toolExecution = 'sequential'
        let mode: CodePermissionMode = permissionMode
        run.setMode = next => { mode = next; void run.approval?.reevaluate().catch(() => {}) }
        // A refused or denied branch change locks the rest of this run to read-only calls (E4.3.4).
        const guard = branchGuard()
        const nativeAfter = session.agent.afterToolCall
        session.agent.afterToolCall = async (context, signal) => {
          const flight = inFlight.get(context.toolCall.id)
          if (flight) {
            inFlight.delete(context.toolCall.id)
            const unreported = prepared!.commands.wasInterrupted(context.toolCall.id)
            // Ending CAS from the Task Manager kills the processes one by one: a command can seem to fail just before CAS itself ends. A failed
            // command that could change something waits before its result counts, so that case is left without an end mark.
            if (!unreported && context.isError && !flight.readonly && context.toolCall.name === 'powershell') {
              await delay(FAILURE_CONFIRM_MS, undefined, { signal: AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])]) }).catch(() => {})
            }
            const cut = unreported || run.controller.signal.aborted || !!signal?.aborted
            if (!cut) {
              endOperation(manager!, context.toolCall.id)
              resolveOperations(manager!, flight.covers)
              if (flight.readonly && !context.isError) inspected = true
            }
          } else if (!context.isError && ['read', 'ls', 'find'].includes(context.toolCall.name)) inspected = true
          const command = context.args && typeof context.args === 'object' && 'command' in context.args && typeof context.args.command === 'string' ? context.args.command : ''
          guard.settle(context.toolCall.name, command, context.isError)
          return nativeAfter?.(context, signal)
        }
        const policyCheck: NonNullable<typeof session.agent.beforeToolCall> = async (context, signal) => {
          const prior = await nativeBefore?.(context, signal)
          if (prior?.block) return prior
          const name = context.toolCall.name
          if (!tools.some(tool => tool.name === name)) return { block: true, reason: 'Herramienta no autorizada.' }
          try { await destination.assertDestination(resolvedModel) } catch { return { block: true, reason: 'El alcance autorizado dejó de estar vigente.', terminate: true } }
          if (name === 'todo') return redirected ? { block: true, reason: 'El usuario dio una nueva indicación.' } : prior
          const lockedCommand = name === 'powershell' && context.args && typeof context.args === 'object' && 'command' in context.args && typeof context.args.command === 'string' ? context.args.command : ''
          const lockReason = await guard.check(name, lockedCommand, () => prepared!.commands.readOnly(lockedCommand, AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])])))
          if (lockReason) return { block: true, reason: lockReason }
          // A denial with a note redirects the turn: nothing else the model had already asked for runs before it reads the new indication.
          if (redirected) return { block: true, reason: 'El usuario dio una nueva indicación; esta operación no se ejecutó.' }
          // The mode can change during a run, after the tools were offered: Plan never writes.
          if (mode === 'Plan' && (name === 'write' || name === 'edit')) return { block: true, reason: PLAN_BLOCK_REASON }
          // E4.3.5: a commit must have the accepted form and a repository in a state where it makes sense, before the user is even asked.
          if (name === 'powershell' && lockedCommand && mode !== 'Plan') {
            const commitReason = await prepared!.commands.commit(lockedCommand, AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])]))
            if (commitReason) return { block: true, reason: commitReason }
          }
          // Permisos 2.2: PowerShell is decided by what the command was proven to do (its operation class) and the mode. Reserved data (class P) is blocked in every
          // mode; an unclassifiable command is never run without asking; pressing Permitir authorizes that one call only.
          const commandText = name === 'powershell' && context.args && typeof context.args === 'object' && 'command' in context.args && typeof context.args.command === 'string' ? context.args.command : ''
          let askCommand = false
          let runBefore: string | undefined
          let always: 'edits' | 'project' | undefined = name === 'write' || name === 'edit' ? 'edits' : undefined
          let remember: (() => void) | undefined
          let readonlyCommand = false
          if (kind === 'code' && name === 'powershell') {
            const operation = await prepared!.commands.operation(commandText, AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])]))
            const policy = decidePowerShell(mode, operation.class, { granted: operation.granted === true, verified: operation.verified === true, saved: operation.saved === true })
            if (policy.decision === 'block') return { block: true, reason: policy.reason ?? 'Operación no permitida.' }
            readonlyCommand = operation.class === 'R'
            askCommand = policy.decision === 'ask'
            // "Permitir siempre": a command that is a verified edit switches the session, any other one is saved for the project.
            if (operation.class !== 'R' && decidePowerShell('Aceptar ediciones', operation.class).decision === 'allow') always = 'edits'
            else if (operation.remember) { always = 'project'; remember = operation.remember }
            // Permisos 2.4: a one-time authorization of a test or build is for the run as it was defined when the user was asked.
            if (operation.class === 'T') runBefore = operation.run?.fingerprint
          }
          // E4.4.6: an operation that shares a target with one whose result was never confirmed is asked again, whatever the mode or the saved permissions.
          let repeats: Operation[] = []
          const covers: string[] = []
          if (kind === 'code' && (name === 'write' || name === 'edit' || name === 'powershell')) {
            const args = context.args as { path?: unknown; command?: unknown }
            const value = name === 'powershell' ? args.command : args.path
            const targets = typeof value === 'string' && !readonlyCommand ? await prepared!.commands.targets(name, value, signal) : []
            if (targets.length) {
              for (const operation of unresolved(manager!)) {
                const saved = operation.targets.length ? operation.targets : await prepared!.commands.targets(operation.tool, operation.path, signal)
                // A session moved to another directory still recognizes what it left unconfirmed in the previous one.
                const known = relocated(saved, execution?.worktree?.moved(request.id))
                if (!sameTargets(targets, known)) continue
                repeats.push(operation)
                // It stops being protected only when a finished run covers everything it touched.
                if (known.every(target => targets.includes(target))) covers.push(operation.key)
              }
            }
            inFlight.set(context.toolCall.id, { targets, readonly: readonlyCommand, covers })
            if (repeats.length) {
              // The real state is looked at first, when anything has been readable in this run.
              if (!inspected && !verifyFirst.has(targets[0]!)) {
                verifyFirst.add(targets[0]!)
                return { block: true, reason: 'Una operación igual quedó sin resultado confirmado. Verificá primero el estado real con operaciones de lectura y, si todavía hace falta, volvé a proponerla para que el usuario la autorice.' }
              }
              always = undefined
              remember = undefined
              if (name === 'powershell') askCommand = true
            }
          }
          // Manual: verified reads run without asking (the native read tools here, PowerShell by its class above), in Chat and in Code; everything else asks.
          const manualAsk = mode === 'Manual' && !['read', 'ls', 'find', 'powershell'].includes(name)
          if (manualAsk || askCommand || repeats.length) {
            setPhase('authorization')
            const requestedPath = (name === 'read' || name === 'write' || name === 'edit') && context.args && typeof context.args === 'object' && 'path' in context.args && typeof context.args.path === 'string'
              ? context.args.path : undefined
            const requestedCommand = name === 'powershell' && context.args && typeof context.args === 'object' && 'command' in context.args && typeof context.args.command === 'string'
              ? context.args.command : undefined
            if (requestedCommand && requestedCommand.length > 20000) return { block: true, reason: 'El comando es demasiado largo para revisarlo completo antes de autorizarlo. Dividilo en pasos más cortos.' }
            // E4.4.5: a commit authorization is bound to the working tree, HEAD's reference and the full commit it was requested on.
            const commitSignal = AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])])
            const commitBefore = requestedCommand ? await prepared!.commands.commitHead(requestedCommand, commitSignal) : { commit: false }
            if (commitBefore.commit && commitBefore.snapshot === undefined) return { block: true, reason: 'No se pudo verificar la rama ni el commit actuales del repositorio, así que no se pidió autorización para el commit. Revisá el estado con un comando de solo lectura.' }
            const preview = name === 'write' || name === 'edit' ? await prepared!.preview(name, context.args, commitSignal) : undefined
            const written = preview && !preview.omitted ? newContent(name, context.args) : undefined
            const copy = written === undefined ? undefined : await Promise.resolve(execution?.secrets?.() ?? []).then(secrets => redactText(written, secrets).slice(0, MAX_COPY_CHARS), () => undefined)
            // A commit authorization is bound to the HEAD it was asked on, so it is never saved.
            if (commitBefore.commit && always === 'project') always = undefined
            const described = name === 'powershell' && context.args && typeof context.args === 'object' && 'description' in context.args && typeof context.args.description === 'string'
              ? context.args.description.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
            const shown = repeats.length && name === 'powershell' ? ('Repite una operación sin resultado confirmado' + (described ? ' · ' + described : '')) : described
            const token = randomUUID()
            const decision = await new Promise<ApprovalDecision>(resolve => {
              const finish = (answer: ApprovalDecision) => {
                run.controller.signal.removeEventListener('abort', cancelApproval)
                signal?.removeEventListener('abort', cancelApproval)
                if (run.approval?.token === token) run.approval = undefined
                watchdog.release('approval:' + token)
                emit({ id: request.id, kind: 'approval', approval: null })
                if (!run.controller.signal.aborted && !signal?.aborted) setPhase('waiting')
                resolve(answer)
              }
              const cancelApproval = () => finish({ accept: false })
              // A mode change decides the pending operation again with the same policy. It answers only if the new mode would not have asked, or blocks it.
              const reevaluate = async () => {
                const next = mode
                let answer: ApprovalDecision & { blocked?: string } | undefined
                if (name === 'powershell') {
                  const operation = await prepared!.commands.operation(commandText, commitSignal)
                  const policy = decidePowerShell(next, operation.class, { granted: operation.granted === true, verified: operation.verified === true, saved: operation.saved === true })
                  if (policy.decision !== 'ask') answer = policy.decision === 'allow' ? { accept: true } : { accept: false, blocked: policy.reason ?? 'Operación no permitida.' }
                } else if (name === 'write' || name === 'edit') {
                  if (next === 'Plan') answer = { accept: false, blocked: PLAN_BLOCK_REASON }
                  else if (next !== 'Manual') answer = { accept: true }
                }
                // Changing the mode never answers for an unconfirmed operation; it can only block it.
                if (repeats.length && answer?.accept) return
                if (answer && mode === next && run.approval?.token === token) finish(answer)
              }
              const automatic = kind === 'code' && mode !== 'Automático' && !repeats.length
              run.approval = { token, tool: name, always, automatic, finish, reevaluate }
              watchdog.hold('approval:' + token)
              run.controller.signal.addEventListener('abort', cancelApproval, { once: true })
              signal?.addEventListener('abort', cancelApproval, { once: true })
              if (run.controller.signal.aborted || signal?.aborted) cancelApproval()
              else emit({ id: request.id, kind: 'approval', approval: { token, tool: name, callId: context.toolCall.id, entry: askingEntry(manager!, context.toolCall.id), scope: prepared!.roots.map(root => root.path).join(' · '), requestedPath, requestedCommand, ...(preview ? { preview } : {}), ...(copy === undefined ? {} : { copy }), ...(shown ? { description: shown } : {}), ...(always ? { always } : {}), automatic } })
            })
            const blocked = (decision as { blocked?: string }).blocked
            if (blocked) return { block: true, reason: blocked }
            if (!decision.accept) {
              guard.settle(name, commandText, true)
              const stopped = run.controller.signal.aborted || !!signal?.aborted
              if (!stopped) userDenied.add(context.toolCall.id)
              const target = name === 'powershell' ? requestedCommand : requestedPath
              if (!stopped && (name === 'write' || name === 'edit' || name === 'powershell') && target !== undefined) {
                const refused = { tool: name, path: preview?.path ?? target, ...(described ? { description: described } : {}) } as const
                manager!.appendCustomEntry(deniedOperationEntry, { toolCallId: context.toolCall.id, ...refused })
                refusedCalls.add(context.toolCall.id)
                const index = context.assistantMessage.content.findIndex(block => block.type === 'toolCall' && block.id === context.toolCall.id)
                emit({ id: request.id, kind: 'block-end', block: { kind: 'denied', index, ...refused } })
              }
              if (!decision.note || stopped) return { block: true, reason: 'El usuario denegó la herramienta.' }
              // Pi's own steering: the note becomes a user message of this same run, saved in the session, delivered before the next request to the model.
              redirected = true
              await session.steer(decision.note)
              return { block: true, reason: 'El usuario denegó la operación y te dio una nueva indicación: seguila.' }
            }
            // A card option that carries a mode applies to the rest of this run here, and to the session in the interface.
            if (decision.mode) mode = decision.mode
            try { await destination.assertDestination(resolvedModel) } catch { return { block: true, reason: 'El alcance autorizado dejó de estar vigente.', terminate: true } }
            if (runBefore !== undefined) {
              const again = await prepared!.commands.operation(commandText, commitSignal)
              if (again.class !== 'T' || again.run?.fingerprint !== runBefore) {
                return { block: true, reason: 'La autorización quedó sin efecto: los scripts, la configuración, las dependencias o el ejecutable de la ejecución cambiaron mientras esperabas la respuesta. No se ejecutó nada. Si querés que se ejecute, proponelo de nuevo para que el usuario lo autorice.' }
              }
            }
            if (commitBefore.commit) {
              // Verified again right before the authorized command starts: a different reference or commit (even a branch at the same hash) voids the authorization.
              const commitAfter = await prepared!.commands.commitHead(requestedCommand!, commitSignal)
              if (commitAfter.snapshot === undefined || commitAfter.snapshot !== commitBefore.snapshot) {
                return { block: true, reason: 'La autorización del commit quedó sin efecto: la rama o el commit actual cambiaron mientras esperabas la respuesta. No se ejecutó nada. Revisá el estado con un comando de solo lectura y, si corresponde, volvé a proponer el commit para que el usuario lo autorice de nuevo.' }
              }
            }
            // Saved only now, once the authorization is known to still hold.
            if (decision.save) remember?.()
            setPhase('tools')
          }
          return prior
        }
        // The start mark is written here, after every check and authorization and right before Pi runs the tool.
        session.agent.beforeToolCall = async (context, signal) => {
          const result = await policyCheck(context, signal)
          const stopped = run.controller.signal.aborted || !!signal?.aborted
          const operation = inFlight.get(context.toolCall.id)
          if (!stopped) {
            if (!result?.block) ran.add(context.toolCall.id)
            else if (!userDenied.has(context.toolCall.id)) ruled.add(context.toolCall.id)
          }
          if (result?.block) { inFlight.delete(context.toolCall.id); if (!stopped) blocked.add(context.toolCall.id) }
          else if (operation && !stopped) { startOperation(manager!, context.toolCall.id, operation.targets, operation.readonly); started.add(context.toolCall.id) }
          else inFlight.delete(context.toolCall.id)
          // E5.1.4: Pi announces a call before these checks; the time of a command counts from here.
          if (!result?.block && !stopped && context.toolCall.name === 'powershell') emit({ id: request.id, kind: 'tool-started', turn, callId: context.toolCall.id })
          return result
        }
      }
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
        emit({ id: request.id, kind: 'phase', phase })
      }
      const runningTools = new Set<string>()
      const thinkingStarts = new Map<number, number>()
      const lastThinkingDelta = new Map<number, number>()
      const reasoningBeforeOutput = new Set<number>()
      const pauseThinking = () => {
        for (const [index, start] of thinkingStarts) {
          const last = lastThinkingDelta.get(index)
          if (last === undefined || reasoningBeforeOutput.has(index)) continue
          reasoningBeforeOutput.add(index)
          emit({ id: request.id, kind: 'reasoning-paused', index, durationMs: Math.round(last - start) })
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
      // E5.1.3: without the list of credentials, nothing partial is shown.
      const secrets = prepared ? await (execution?.secrets?.() ?? Promise.resolve([])).catch(() => undefined) : undefined
      if (secrets) outputs = partialOutputs(secrets, (turn, callId, text, truncated) => {
        if (!run.controller.signal.aborted) emit({ id: request.id, kind: 'tool-output', turn, callId, text, truncated })
      })
      // E5.1.8A: Code shows the occupancy while the run works.
      if (kind === 'code') progress = contextProgress(() => contextSnapshot(manager!, request.model, session.getContextUsage()?.tokens),
        context => emit({ id: request.id, kind: 'context', context }), () => !run.controller.signal.aborted)
      unsubscribe = session.subscribe(event => {
        // Any session event is activity; a running tool suspends the silence timer until it ends.
        if (event.type === 'tool_execution_start') watchdog.hold('tool:' + event.toolCallId)
        else if (event.type === 'tool_execution_end') watchdog.release('tool:' + event.toolCallId)
        else watchdog.touch()
        if (event.type === 'message_start' && event.message.role === 'assistant') emit({ id: request.id, kind: 'turn', turn: ++turn })
        if (event.type === 'tool_execution_start') {
          targets.set(event.toolCallId, event.args)
          const tool = { id: event.toolCallId, name: event.toolName, ...toolInput(event.args), status: 'running' as const }
          emit({ id: request.id, kind: 'tool', turn, tool })
          const entry = askingEntry(manager!, event.toolCallId)
          const index = content.findIndex(block => block.type === 'toolCall' && block.id === event.toolCallId)
          if (entry && index >= 0) {
            callBlocks.set(event.toolCallId, { index, entry })
            emit({ id: request.id, kind: 'block-end', block: { kind: 'tool', index, entry, tool } })
          }
        }
        if (event.type === 'tool_execution_update' && ran.has(event.toolCallId)) {
          const partial = event.partialResult as { content?: Array<{ type: string; text?: string }>; details?: unknown } | undefined
          outputs?.update(turn, event.toolCallId, (partial?.content ?? []).flatMap(block => block.type === 'text' && block.text ? [block.text] : []).join(''), piTruncated(partial?.details))
        }
        if (event.type === 'tool_execution_end') {
          // Pi times the tool itself, not the wait for an authorization.
          const durationMs = blocked.has(event.toolCallId) ? undefined : event.durationMs
          const id = event.toolCallId, block = callBlocks.get(id)
          // For what changes something, the interruption journal is what reopening will tell.
          const journal = event.isError && kind === 'code' && ran.has(id) && block
            ? operations(manager!).find(operation => operation.key === block.entry + ':' + id)?.state : undefined
          const status: ToolStatus = refusedCalls.has(id) || userDenied.has(id) ? 'denied' : ruled.has(id) ? 'blocked' : !event.isError ? 'done'
            : journal ?? (!run.controller.signal.aborted ? (prepared?.rejected?.(id) ? 'blocked' : 'error') : ran.has(id) ? 'cancelled' : 'not-run')
          const tool = { id, name: event.toolName, ...toolInput(targets.get(id)), ...(event.isError ? {} : toolOutcome((event.result as { details?: unknown } | undefined)?.details, event.toolName, targets.get(id))), status,
            ...(durationMs !== undefined ? { durationMs } : {}) }
          outputs?.done(id)
          pending.delete(id)
          // Pi only records an error: what kind it was is CAS's to remember. A denied write or command has its own record.
          if (block && !journal && (status === 'blocked' || status === 'cancelled' || status === 'not-run' || status === 'denied' && !refusedCalls.has(id))) {
            markCall(manager!, block.entry, id, status)
          }
          emit({ id: request.id, kind: 'tool', turn, tool })
          // A refusal already took the place of this call in the answer.
          if (block && !refusedCalls.has(id)) emit({ id: request.id, kind: 'block-end', block: { kind: 'tool', index: block.index, entry: block.entry, tool } })
        }
        if (event.type === 'turn_end') { saveTimings(); progress?.settle() }
        // Nothing of the answer is saved when it starts, so this reading does not include it.
        if (event.type === 'message_start' && event.message.role === 'assistant') {
          progress?.settle()
          // The server is answering, so the model is loaded: ask once what capacity it loaded with.
          if (!capacityAsked) { capacityAsked = true; resolution.observeCapacity?.() }
        }
        if (event.type === 'message_update') progress?.partial(event.message)
        if (event.type === 'message_end' && event.message.role !== 'system') progress?.appended()
        if (event.type === 'message_end' && event.message.role === 'assistant') {
          const now = performance.now()
          for (const index of thinkingStarts.keys()) endThinking(index, now)
          providerMessage = event.message.stopReason === 'error' ? event.message.errorMessage ?? '' : undefined
          outputLimit = event.message.stopReason === 'length'
          content = event.message.content
          for (const set of [pending, ran, userDenied, ruled]) set.clear()
          callBlocks.clear()
          for (const block of event.message.content) if (block.type === 'toolCall') pending.add(block.id)
          for (const block of event.message.content) if (block.type === 'toolCall' && (block.name === 'write' || block.name === 'edit' || block.name === 'powershell')) asked.add(block.id)
          receivedText = !!messageText(event.message.content).trim()
        }
        if (run.controller.signal.aborted) return
        if (event.type === 'message_start' && event.message.role === 'user' && redirected) {
          redirected = false
          emit({ id: request.id, kind: 'user', text: messageText(event.message.content) })
        }
        if (event.type === 'turn_start') setPhase('connecting')
        if (event.type === 'message_start' && event.message.role === 'assistant') {
          thinkingStarts.clear()
          lastThinkingDelta.clear()
          reasoningBeforeOutput.clear()
          emit({ id: request.id, kind: 'assistant' })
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
              emit({ id: request.id, kind: 'reasoning', index: update.contentIndex, text: update.delta })
              break
            }
            case 'thinking_end': {
              const durationMs = endThinking(update.contentIndex, performance.now())
              const block = update.partial.content[update.contentIndex]
              if (block?.type === 'thinking' && !block.redacted) {
                emit({ id: request.id, kind: 'block-end',
                  block: { kind: 'reasoning', index: update.contentIndex, text: update.content, durationMs } })
              }
              if (phase === 'reasoning') setPhase('waiting')
              break
            }
            case 'text_start': pauseThinking(); setPhase('responding'); break
            case 'text_delta':
              if (phase === 'reasoning') pauseThinking()
              setPhase('responding')
              emit({ id: request.id, kind: 'text', index: update.contentIndex, text: update.delta })
              break
            case 'text_end':
              emit({ id: request.id, kind: 'block-end', block: { kind: 'text', index: update.contentIndex, text: update.content } })
              break
            case 'toolcall_start':
            case 'toolcall_delta': {
              pauseThinking()
              if (phase === 'reasoning' || kind === 'code' && phase === 'responding') setPhase('waiting')
              const block = update.partial.content[update.contentIndex]
              if (kind === 'code' && block?.type === 'toolCall' && block.name && block.id && block.name !== 'todo') {
                emit({ id: request.id, kind: 'tool-preview', tool: { id: block.id, name: block.name, ...toolInput(block.arguments) } })
              }
              break
            }
          }
        }
        if (event.type === 'agent_settled' && phase === 'reasoning') setPhase('waiting')
      })
      run.controller.signal.throwIfAborted()
      beginRun(manager, runId, startedAt)
      tracked = true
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
      if (run.controller.signal.aborted) { markSkipped(); return complete(stopped()) }
      if (providerMessage !== undefined) return complete({ error: generationError(providerMessage) })
      if (outputLimit) return complete({ error: 'La respuesta alcanzó el límite de salida del modelo.' })
      if (!receivedText) return complete({ error: 'El modelo no devolvió texto.' })
      const reply = complete({}, true)
      titles.schedule(manager, resolution.runtime, resolution.model, messagesFor(manager).find(message => message.role === 'user')?.text ?? text)
      return reply
    } catch (error) {
      markSkipped()
      closeRun(run.controller.signal.aborted && !timedOut ? 'cancelled' : 'error')
      if (manager && retryEntry && previousLeaf) finishRetry(manager, previousLeaf)
      return { ...(run.controller.signal.aborted ? stopped() : { error: error instanceof AttachmentError ? error.message : generationError(error) }),
        ...(manager ? historyFor(manager) : {}) }
    } finally {
      markSkipped()
      progress?.close()
      outputs?.close()
      over = true
      watchdog.stop()
      unsubscribe?.()
      run.controller.signal.removeEventListener('abort', cancel)
      try { run.session?.dispose() } finally {
        prepared?.destination.finishSend()
        if (prepared) await execution?.closeSession(request.id).catch(() => {})
        if (active === run) active = undefined
        void titles.flush(request.id)
      }
    }
  }

  /** `persisted` tells the renderer whether to give the text back to the composer; undefined when it cannot be known. */
  function withPersistence(reply: ChatReply, run: Run): ChatReply {
    let persisted: boolean | undefined
    try { persisted = run.persisted ? run.persisted() : false } catch { persisted = undefined }
    return persisted === undefined ? reply : { ...reply, persisted }
  }

  return {
    async request(value: unknown): Promise<ChatReply> {
      if (!validChatRequest(value, kind)) return { error: 'Solicitud de Chat inválida.' }
      if (value.action === 'read') {
        if (active?.id === value.id) return { error: 'Esperá a que termine la respuesta.' }
        try {
          const manager = await managerFor(value.id, false)
          if (manager) recoverRetry(manager, false)
          return { ...(manager ? { ...historyFor(manager), title: titles.read(manager) } : { messages: [] }) }
        } catch { return { error: 'No se pudo leer la sesión de Pi.' } }
      }
      if (value.action === 'result') {
        try {
          // Reading never waits for the run nor touches it: its own manager once it has one, the saved session before that.
          const manager = (active?.id === value.id ? active.manager : undefined) ?? await managerFor(value.id, false)
          const result = manager ? toolResultOf(manager, value.entry, value.callId, await execution?.secrets?.() ?? []) : undefined
          return result ? { result } : { error: 'No hay un resultado registrado para esa llamada.' }
        } catch { return { error: 'No se pudo leer el resultado.' } }
      }
      if (value.action === 'rename') {
        const title = await titles.rename(value.id, value.title)
        return title ? { title } : { error: 'No se encontró la conversación.' }
      }
      if (value.action === 'approve') {
        const pending = active?.id === value.id ? active.approval : undefined
        if (!pending || pending.token !== value.token) return { error: 'La solicitud de aprobación ya no está vigente.' }
        const offered = (value.mode !== 'Aceptar ediciones' || pending.always === 'edits') && (value.mode !== 'Automático' || pending.automatic) && (!value.save || pending.always === 'project')
          && (value.note === undefined || ['write', 'edit', 'powershell'].includes(pending.tool))
        if (!offered) return { error: 'Esta autorización no admite esa opción.' }
        pending.finish({ accept: value.accept, ...(value.mode ? { mode: value.mode } : {}), ...(value.save ? { save: true } : {}), ...(value.note ? { note: value.note.trim() } : {}) })
        return {}
      }
      if (value.action === 'mode') {
        if (active?.id === value.id) active.setMode?.(value.mode)
        return {}
      }
      if (held.has(value.id) && (value.action === 'send' || value.action === 'retry' || value.action === 'select')) return { error: 'La conversación se está cerrando.' }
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
          const user = manager && chatBranches(manager).userFor(value.response)
          if (kind === 'code' && manager && user && mutationSince(manager, user)) return { error: 'Esta respuesta incluye cambios de archivos. No se puede cambiar la rama.' }
          if (!manager || run.controller.signal.aborted || !chatBranches(manager).select(value.response, value.target)) {
            return { error: 'La respuesta alternativa ya no está disponible.' }
          }
          return historyFor(manager)
        } catch { return { error: 'No se pudo cambiar la rama de Pi.' } }
        finally { if (active === run) active = undefined; void titles.flush(value.id) }
      })() : generate(value, run).then(reply => value.action === 'send' ? withPersistence(reply, run) : reply)
      return run.promise
    },
    /** A run is in progress, including one waiting for an authorization. */
    busy: () => active !== undefined,
    running: (id: string) => active?.id === id,
    /** E4.4.7: ends the run of one conversation and keeps new ones out until the returned function is called. */
    async hold(id: string) {
      held.add(id)
      const run = active
      if (run?.id === id) { run.controller.abort(); await run.promise }
      return () => { held.delete(id) }
    },
    /** True while the session has an operation whose result was never confirmed. */
    async unresolved(id: string) {
      const manager = await managerFor(id, false)
      return !!manager && unresolved(manager).length > 0
    },
    /** E4.4.7: deletes the history of a deleted session, as Pi's own session picker does: the session file itself. */
    async forget(id: string) {
      const manager = await managerFor(id, false)
      const file = manager?.getSessionFile()
      if (file) await unlink(file).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error })
      repo.removeChatFile(id)
    },
    revokeFolder(id: string) { if (active?.roots?.includes(id)) active.controller.abort() },
    invalidateWorkspace(id: string) { if (active?.workspaceId === id) active.controller.abort() },
    async stop() {
      const run = active
      run?.controller.abort()
      await run?.promise
      await titles.stop()
    },
  }
}
