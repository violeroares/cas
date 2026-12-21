import { useEffect, useSyncExternalStore } from 'react'
import type { ToolResult, ActiveExecutionPhase, ApprovalDecision, AssistantBlock, ChatAttachment, ChatBridge, ChatDelta, ChatMessage, ChatReply, ChatRequest, ChatUpload, ChatApproval, AgentKind, AgentScope, ChatTitle, ExecutionOutcome, CodePermissionMode } from './chat-contract'
import { pauseClock, type ActivityClock } from './activity-line'
import { applyExecution, type RunRecord, type SessionStats, type ToolPreview } from './execution-model'
import type { ContextSnapshot } from './context-usage'

const desktop = (window as Window & { desktop?: {
  chat: ChatBridge
  code: ChatBridge
  onChatDelta: (listener: (delta: ChatDelta) => void) => () => void
} }).desktop
interface ChatView {
  messages: ChatMessage[]
  approval?: ChatApproval
  busy?: boolean
  navigating?: boolean
  error?: string
  execution?: ActivityClock & { phase: ActiveExecutionPhase | ExecutionOutcome; finishedAt?: number; run?: string }
  /** E5.1.4: when each command in progress started to run, by call id. */
  started?: Record<string, number>
  /** E5.1.1: the runs Main recorded, and the one in progress as its events build it. No view shows them yet. */
  runs?: RunRecord[]
  live?: RunRecord
  toolPreview?: ToolPreview
  /** E5.1.8A: occupancy of the context, Code only. */
  context?: ContextSnapshot
  /** E5.1.4: totals of the session, Code only; they change when a run ends. */
  stats?: SessionStats
  /** E5.1.3: what each running command has printed so far, by call id. */
  outputs?: Record<string, { text: string; truncated: boolean }>
}
const bridge = (kind: AgentKind) => kind === 'code' ? desktop?.code : desktop?.chat
const empty: ChatView = { messages: [] }
const views = new Map<string, ChatView>()
const listeners = new Set<() => void>()
const subscribers = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const view = (id: string) => views.get(id) ?? empty
const update = (id: string, next: ChatView) => {
  views.set(id, next)
  for (const listener of listeners) listener()
}

/** E5.1.1: executions that already ended here; a late announcement of one cannot take the place of the next. */
const ended = new Set<string>()

let titleListener: ((id: string, title: ChatTitle) => void) | undefined
export const onChatTitle = (listener: (id: string, title: ChatTitle) => void) => { titleListener = listener }
export async function renameChat(id: string, title: string, kind: AgentKind = 'chat') {
  try {
    const reply = await bridge(kind)?.({ action: 'rename', id, title })
    if (reply?.title) { titleListener?.(id, reply.title); return true }
  } catch { /* The existing title remains available. */ }
  return false
}

desktop?.onChatDelta(event => {
  const { id } = event
  if (event.kind === 'title') { titleListener?.(id, { title: event.title, titleSource: event.titleSource }); return }
  const state = view(id)
  if (!state.busy || !state.execution) return
  // E5.1.1: an execution is the one announced first; a late event of another one changes nothing.
  if (event.kind === 'run') {
    if (!state.execution.run && event.run && !ended.has(event.run)) update(id, { ...state, execution: { ...state.execution, run: event.run }, live: applyExecution(undefined, { ...event, run: event.run }) })
    return
  }
  if (event.run && event.run !== state.execution.run) return
  if (event.kind === 'tool-preview') { update(id, { ...state, toolPreview: event.tool }); return }
  if (event.kind === 'turn' || event.kind === 'tool') {
    let { outputs, started } = state
    if (event.kind === 'tool' && event.tool.status !== 'running') {
      if (outputs?.[event.tool.id]) { const { [event.tool.id]: _, ...rest } = outputs; outputs = rest }
      if (started?.[event.tool.id] !== undefined) { const { [event.tool.id]: _, ...rest } = started; started = rest }
    }
    update(id, { ...state, outputs, started, toolPreview: undefined, live: applyExecution(state.live, { ...event, run: event.run! }) })
    return
  }
  if (event.kind === 'tool-output') {
    update(id, { ...state, outputs: { ...state.outputs, [event.callId]: { text: event.text, truncated: event.truncated } } })
    return
  }
  if (event.kind === 'tool-started') { update(id, { ...state, started: { ...state.started, [event.callId]: performance.now() } }); return }
  if (event.kind === 'context') { update(id, { ...state, context: event.context }); return }
  if (event.kind === 'approval') { update(id, { ...state, approval: event.approval ?? undefined, execution: pauseClock(state.execution, !!event.approval, performance.now()) }); return }
  if (event.kind === 'phase') {
    update(id, { ...state, toolPreview: event.phase === 'reasoning' || event.phase === 'responding' ? undefined : state.toolPreview, execution: { ...state.execution, phase: event.phase } })
    return
  }
  if (event.kind === 'user') { update(id, { ...state, messages: [...state.messages, { role: 'user', text: event.text }] }); return }
  const previous = state.messages.at(-1)
  const draft = previous?.role === 'assistant' && !previous.id ? previous : undefined
  if (event.kind === 'assistant') {
    if (!draft || draft.blocks?.length) {
      update(id, { ...state, messages: [...state.messages, { role: 'assistant', text: '', blocks: [] }] })
    }
    return
  }
  const index = event.kind === 'block-end' ? event.block.index : event.index
  const blocks = draft?.blocks ?? []
  const old = blocks.find(block => block.index === index)
  let block: AssistantBlock
  if (event.kind === 'block-end') {
    block = event.block
  } else if (event.kind === 'reasoning-paused') {
    if (old?.kind !== 'reasoning') return
    block = { ...old, receiving: false, durationMs: event.durationMs }
  } else {
    block = { index, kind: event.kind, text: (old?.text ?? '') + event.text,
      ...(event.kind === 'reasoning' ? { receiving: true } : {}) }
  }
  const ordered = [...blocks.filter(item => item.index !== index), block].sort((a, b) => a.index - b.index)
  const text = ordered.filter(item => item.kind === 'text').map(item => item.text).join('\n')
  const messages = draft ? state.messages.slice(0, -1) : state.messages
  update(id, { ...state, messages: [...messages, { role: 'assistant', text, blocks: ordered }] })
})

/** Ids of the sessions with a run in progress (sorted, joined by a comma so the snapshot is a stable primitive). */
const busyKey = () => [...views].filter(([, state]) => state.busy).map(([id]) => id).sort().join(',')
export const busyChatIds = (): string[] => { const key = busyKey(); return key ? key.split(',') : [] }
/** Current execution phase of a session, for views that must react the moment it changes (for example when a worktree has just been linked). */
export function useChatPhase(id?: string) { return useSyncExternalStore(subscribers, () => id ? view(id).execution?.phase : undefined) }

export function useBusyChats(): string[] {
  const key = useSyncExternalStore(subscribers, busyKey)
  return key ? key.split(',') : []
}

export function useChat(id?: string, kind: AgentKind = 'chat') {
  const state = useSyncExternalStore(subscribers, () => id ? view(id) : empty)
  useEffect(() => {
    if (!id || views.has(id) || !desktop) return
    let mounted = true
    void bridge(kind)?.({ action: 'read', id }).then(reply => {
      if (reply.title) titleListener?.(id, reply.title)
      if (mounted && !views.has(id)) update(id, { messages: reply.messages ?? [], runs: reply.runs, context: reply.context, stats: reply.stats, error: reply.error })
    }).catch(() => {
      if (mounted && !views.has(id)) update(id, { messages: [], error: 'No se pudo abrir la sesión de Chat.' })
    })
    return () => { mounted = false }
  }, [id, kind])
  return state
}

function changeChat(request: Extract<ChatRequest, { action: 'send' | 'retry' | 'select' }>, preview: (messages: ChatMessage[]) => ChatMessage[], rejected?: () => void, kind: AgentKind = 'chat') {
  const { id } = request
  const current = view(id)
  if (current.busy || current.navigating) return false
  const previous = current.messages
  const navigating = request.action === 'select'
  const startedAt = performance.now()
  const finished = (phase: ExecutionOutcome): ChatView['execution'] => {
    const run = view(id).execution?.run
    if (run) ended.add(run)
    return navigating ? undefined : { phase, startedAt, finishedAt: performance.now() }
  }
  update(id, { messages: preview(previous), busy: !navigating, navigating,
    execution: navigating ? undefined : { phase: 'initializing', startedAt }, runs: current.runs, stats: current.stats,
    // A retry or another answer is another branch: its figure is not this one.
    context: request.action === 'send' ? current.context : undefined })
  /** Whether Pi kept the message that was sent, from the history it returned or, failing that, from the saved one. Undefined: it cannot be told. */
  const kept = async (reply?: ChatReply): Promise<{ persisted?: boolean; history?: ChatReply }> => {
    if (request.action !== 'send') return {}
    if (reply?.persisted !== undefined) return { persisted: reply.persisted }
    const settle = (history?: ChatReply) => history?.messages ? persistedIn(history.messages, previous, request.text) : undefined
    const direct = settle(reply)
    if (direct !== undefined) return { persisted: direct }
    try {
      const history = await bridge(kind)?.({ action: 'read', id })
      const persisted = settle(history)
      return persisted === undefined ? {} : { persisted, history }
    } catch { return {} }
  }
  void (async () => {
    try {
      const reply = await bridge(kind)?.(request)
      const error = reply ? reply.error : 'Abrí CAS en Electron para usar Chat.'
      const { persisted, history } = error ? await kept(reply) : {}
      // Not knowing is not the same as «not saved»: the message stays on screen and the text is not given back to the composer.
      const unknown = !!error && request.action === 'send' && !!reply && persisted === undefined
      const shown = history ?? reply
      update(id, {
        messages: unknown ? preview(previous) : shown?.messages ?? previous,
        runs: shown?.messages ? shown.runs : current.runs,
        context: shown?.messages ? shown.context : current.context,
        stats: shown?.messages ? shown.stats : current.stats,
        error,
        execution: finished(error ? 'error' : reply?.cancelled ? 'cancelled' : 'completed'),
      })
      if (error && !unknown && persisted !== true) rejected?.()
    } catch {
      const { persisted, history } = await kept()
      update(id, { messages: persisted === undefined && request.action === 'send' ? preview(previous) : history?.messages ?? previous, runs: history?.messages ? history.runs : current.runs,
        context: history?.messages ? history.context : current.context, stats: history?.messages ? history.stats : current.stats, execution: finished('error'),
        error: 'Se interrumpió la comunicación con el servicio de Chat.' })
      if (persisted === false) rejected?.()
    }
  })()
  return true
}

/** The user message the history gained over `before`, compared by identity (a new user entry) and by text. */
export function persistedIn(history: ChatMessage[], before: ChatMessage[], text: string) {
  const users = (list: ChatMessage[]) => list.filter(message => message.role === 'user')
  const now = users(history)
  return now.length > users(before).length && now.at(-1)!.text === text.trim()
}

export function sendChat(id: string, model: string, effort: string, text: string, uploads?: ChatUpload[], attachments?: ChatAttachment[], rejected?: () => void, scope?: AgentScope, kind: AgentKind = 'chat') {
  return changeChat({ action: 'send', id, model, effort, text, uploads, scope },
    previous => [...previous, { role: 'user', text: text.trim(), attachments }], rejected, kind)
}

/** Runs again the turn of the last message when it ended without an answer (an error or a stop). Nothing is added to the conversation. */
export function retryFailedTurn(id: string, model: string, effort: string, scope?: AgentScope, kind: AgentKind = 'chat') {
  const messages = view(id).messages
  const index = messages.length - 1 - [...messages].reverse().findIndex(message => message.role === 'user')
  const user = messages[index]
  if (!user?.id || user.role !== 'user' || user.retryable === false || messages.slice(index + 1).some(message => message.role === 'assistant' && message.text)) return false
  return changeChat({ action: 'retry', id, user: user.id, model, effort, scope }, previous => previous.slice(0, index + 1), undefined, kind)
}

export function retryChat(id: string, response: string, model: string, effort: string, scope?: AgentScope, kind: AgentKind = 'chat') {
  const index = view(id).messages.findIndex(message => message.id === response && message.role === 'assistant')
  if (index < 0) return false
  return changeChat({ action: 'retry', id, response, model, effort, scope }, previous => previous.slice(0, index), undefined, kind)
}

export function selectChatReply(id: string, response: string, target: string, kind: AgentKind = 'chat') {
  return changeChat({ action: 'select', id, response, target }, previous => previous, undefined, kind)
}

export function stopChat(id: string, kind: AgentKind = 'chat') {
  void bridge(kind)?.({ action: 'stop', id }).catch(() => {
    const state = view(id)
    if (state.busy) update(id, { ...state, error: 'No se pudo solicitar la cancelación.' })
  })
}

/** The session's permission mode changed: Main decides a pending authorization again with its own policy. */
export function changeCodeMode(id: string, mode: CodePermissionMode) {
  void bridge('code')?.({ action: 'mode', id, mode }).catch(() => {})
}
/** E5.1.3: the result of one call of a Code session, when its line is opened. */
export async function loadToolResult(id: string, entry: string, callId: string): Promise<{ result?: ToolResult; error?: string }> {
  try {
    const reply = await bridge('code')?.({ action: 'result', id, entry, callId })
    return reply?.result ? { result: reply.result } : { error: reply?.error ?? 'No se pudo leer el resultado.' }
  } catch { return { error: 'No se pudo leer el resultado.' } }
}

export async function decideChatApproval(id: string, token: string, decision: ApprovalDecision, kind: AgentKind = 'chat') {
  try { const reply = await bridge(kind)?.({ action: 'approve', id, token, ...decision }); return !!reply && !reply.error } catch { return false }
}
