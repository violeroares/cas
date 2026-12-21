import type { ModelRuntime, SessionManager } from '@earendil-works/pi-coding-agent'
import type { Api, Model } from '@earendil-works/pi-ai/compat'
import { MAX_CHAT_TITLE_CHARS, provisionalChatTitle, type ChatTitle, type ChatTitleSource } from '../src/chat-contract'
import { getSupportedThinkingLevels } from './thinking'
import { cleanGeneratedTitle, titlePrompt } from './title-text'
import type { Repositories } from './repositories'

const stateEntry = 'cas.chat.title-state'
const attemptEntry = 'cas.chat.title-attempt'
const sources: ChatTitleSource[] = ['provisional', 'generated', 'manual']

function nativeTitle(manager: SessionManager): ChatTitle | undefined {
  const title = manager.getSessionName()
  if (!title) return
  const entry = manager.getEntries().reverse().find(item => item.type === 'custom' && item.customType === stateEntry)
  const source = entry?.type === 'custom' && sources.includes(entry.data as ChatTitleSource) ? entry.data as ChatTitleSource : 'manual'
  return { title, titleSource: source }
}

/** Pi owns the name and the one-time attempt marker. CAS caches the display name in existing conversation metadata. */
export function chatTitles(repo: Repositories, open: (id: string, create: boolean) => Promise<SessionManager | undefined>, busy: (id: string) => boolean,
  publish: (id: string, title: ChatTitle) => void) {
  const pending = new Map<string, ChatTitle>()
  const jobs = new Map<string, { controller: AbortController; promise: Promise<void> }>()
  /** The title is tried once per conversation: a failure or a timeout is final. Only the user sending a new message while it ran gives it another go. */
  const attempted = (manager: SessionManager) => {
    const last = manager.getEntries().filter(entry => entry.type === 'custom' && entry.customType === attemptEntry).at(-1)
    return last?.type === 'custom' && last.data === true
  }
  const flushing = new Map<string, Promise<void>>()

  function notify(id: string, title: ChatTitle) {
    repo.setChatTitle(id, title)
    publish(id, title)
  }
  function persist(manager: SessionManager, title: ChatTitle) {
    manager.appendSessionInfo(title.title)
    manager.appendCustomEntry(stateEntry, title.titleSource)
    notify(manager.getSessionId(), title)
  }
  function current(manager: SessionManager): ChatTitle | undefined {
    const cached = repo.chatTitle(manager.getSessionId())
    if (cached?.titleSource === 'manual') return { title: cached.title, titleSource: 'manual' }
    return nativeTitle(manager)
  }
  function flush(id: string): Promise<void> {
    const existing = flushing.get(id)
    if (existing) return existing
    if (!pending.has(id) || busy(id)) return Promise.resolve()
    const started = pending.get(id)
    const operation = (async () => {
      try {
        const manager = await open(id, false)
        if (busy(id)) return
        const next = pending.get(id)
        if (!next) return
        if (manager && (next.titleSource === 'manual' || current(manager)?.titleSource !== 'manual')) persist(manager, next)
        pending.delete(id)
      } catch { /* The existing cached or provisional title remains usable. */ }
    })().finally(() => {
      flushing.delete(id)
      if (pending.has(id) && pending.get(id) !== started && !busy(id)) void flush(id)
    })
    flushing.set(id, operation)
    return operation
  }
  return {
    initialize(manager: SessionManager, text: string) {
      const id = manager.getSessionId()
      const cached = repo.chatTitle(id)
      const known = current(manager)
      if (known) {
        if (known.titleSource === 'manual' && nativeTitle(manager)?.title !== known.title) persist(manager, known)
        return
      }
      const legacyName = cached?.title && !cached.titleSource && cached.title !== 'Nueva conversación' && !cached.title.startsWith('Chat · ')
      if (legacyName) { persist(manager, { title: cached!.title, titleSource: 'manual' }); return }
      // Older conversations with established responses retain their existing names.
      if (manager.getEntries().some(entry => entry.type === 'message' && entry.message.role === 'assistant')) return
      persist(manager, { title: provisionalChatTitle(text), titleSource: 'provisional' })
    },
    schedule(manager: SessionManager, runtime: ModelRuntime, model: Model<Api>, firstMessage: string) {
      const id = manager.getSessionId()
      if (current(manager)?.titleSource !== 'provisional' || jobs.has(id) || pending.get(id)?.titleSource === 'manual' ||
          attempted(manager)) return
      // Mark the attempt before contacting the provider, including failures or interrupted runs.
      try { manager.appendCustomEntry(attemptEntry, true) } catch { return }
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 30_000)
      const promise = (async () => {
        try {
          // No `reasoning` option: Pi sends the model its own way of answering without thinking. One that cannot switch it off gets room for it.
          const thinks = model.reasoning && !getSupportedThinkingLevels(model).includes('off')
          const result = await runtime.completeSimple(model, { systemPrompt: titlePrompt,
            messages: [{ role: 'user', content: firstMessage.trim().slice(0, 1200) || 'Chat con adjuntos', timestamp: Date.now() }] },
            { signal: controller.signal, maxTokens: thinks ? 1024 : 64 })
          if (controller.signal.aborted || result.stopReason !== 'stop') return
          const title = cleanGeneratedTitle(result.content.filter(block => block.type === 'text').map(block => block.text).join('\n'), firstMessage)
          if (!title || title.length > MAX_CHAT_TITLE_CHARS || repo.chatTitle(id)?.titleSource === 'manual' || pending.get(id)?.titleSource === 'manual') return
          pending.set(id, { title, titleSource: 'generated' })
          await flush(id)
        } catch { /* Keep the provisional title on any failure. */ }
        finally { clearTimeout(timeout); jobs.delete(id) }
      })()
      jobs.set(id, { controller, promise })
    },
    /** A new message of the conversation starts: a title still being asked for would compete with it for a local model, so it stops and is asked again later. */
    defer(manager: SessionManager) {
      const job = jobs.get(manager.getSessionId())
      if (!job) return
      job.controller.abort()
      try { manager.appendCustomEntry(attemptEntry, false) } catch { /* The title simply stays provisional. */ }
    },
    async rename(id: string, name: string): Promise<ChatTitle | undefined> {
      if (!repo.chatTitle(id) && !repo.chatFile(id)) return
      const title: ChatTitle = { title: name.trim(), titleSource: 'manual' }
      jobs.get(id)?.controller.abort()
      pending.set(id, title)
      notify(id, title)
      await flush(id)
      return title
    },
    read(manager: SessionManager) {
      const title = current(manager)
      if (title) repo.setChatTitle(manager.getSessionId(), title)
      return title
    },
    flush,
    async stop() {
      const running = [...jobs.values()]
      for (const job of running) job.controller.abort()
      await Promise.allSettled(running.map(job => job.promise))
      await Promise.all([...pending.keys()].map(flush))
    },
  }
}
