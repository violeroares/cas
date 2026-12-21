import type { SessionEntry, SessionManager } from '@earendil-works/pi-coding-agent'
import type { AssistantBlock, ChatAttachment, ChatMessage } from '../src/chat-contract'
import type { ToolRecord } from '../src/execution-model'
import { operations } from './effect-journal'
import { attachmentInput, chatAttachmentsEntry, documentContents, isChatImage, type AttachmentManifest } from './chat-attachments'

const attempt = 'cas.chat.retry'
const outcome = 'cas.chat.retry.result'
const selection = 'cas.chat.branch'
/** A file operation the user denied from its card: the only record of what the card was about, kept in Pi's own session. */
export const deniedOperationEntry = 'cas.chat.denied'
/** E4.4.7: added to the context when the session moved to another directory, and shown in the conversation. */
export const worktreeNoticeEntry = 'cas.worktree.notice'
/** `path` is the file, or the command for a PowerShell card. */
export interface DeniedOperation { toolCallId: string; tool: 'write' | 'edit' | 'powershell'; path: string; description?: string }

export const messageText = (content: string | { type: string; text?: string }[]) =>
  typeof content === 'string' ? content : content.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n')

/** An unfinished retry has no committed branch. Restore the previous Pi leaf on reopen. */
export function recoverRetry(manager: SessionManager, persist = true) {
  const entries = manager.getEntries()
  const marker = [...entries].reverse().find(entry => entry.type === 'custom' && (entry.customType === attempt || entry.customType === outcome))
  if (marker?.type === 'custom' && marker.customType === attempt && typeof marker.data === 'string' && manager.getEntry(marker.data)) {
    if (persist) finishRetry(manager, marker.data)
    else manager.branch(marker.data)
  }
}

/** A user message of the active branch that has no answer with text after it: its turn failed or was stopped. */
export function unansweredUser(manager: SessionManager, user: string) {
  const branch = manager.getBranch()
  const index = branch.findIndex(entry => entry.id === user)
  return isUserEntry(branch[index]) && !branch.slice(index + 1).some(entry => entry.type === 'message' && entry.message.role === 'assistant' && !!messageText(entry.message.content))
}
const isUserEntry = (entry?: SessionEntry) => entry?.type === 'message' && entry.message.role === 'user'

export function beginRetry(manager: SessionManager, user: string, previous: string) {
  manager.branch(user)
  return manager.appendCustomEntry(attempt, previous)
}

export function finishRetry(manager: SessionManager, leaf: string, committedAttempt?: string) {
  manager.branch(leaf)
  manager.appendCustomEntry(outcome, committedAttempt)
}

type EntryMessage = Extract<SessionEntry, { type: 'message' }>
const isUser = (entry?: SessionEntry): entry is EntryMessage => entry?.type === 'message' && entry.message.role === 'user'

export function attachmentManifests(manager: SessionManager) {
  const manifests = new Map<string, AttachmentManifest>()
  const pending = new Map<string, AttachmentManifest>()
  for (const entry of manager.getEntries()) {
    let manifest = entry.parentId ? pending.get(entry.parentId) : undefined
    if (entry.type === 'custom' && entry.customType === chatAttachmentsEntry) {
      const data = entry.data as AttachmentManifest | undefined
      manifest = data && typeof data.input === 'string' && typeof data.route === 'string' &&
        Number.isSafeInteger(data.textLength) && data.textLength >= 0 && Array.isArray(data.files) &&
        data.files.every(file => file && typeof file.name === 'string' && typeof file.image === 'boolean') ? data : undefined
    }
    if (!manifest) continue
    if (entry.type === 'message' && entry.message.role === 'user') {
      const content = entry.message.content
      const images = typeof content === 'string' ? 0 : content.filter(block => block.type === 'image').length
      if (manifest.input === attachmentInput(messageText(content), images)) manifests.set(entry.id, manifest)
    } else {
      pending.set(entry.id, manifest)
    }
  }
  return manifests
}

export function chatBranches(manager: SessionManager, durations?: ReadonlyMap<string, ReadonlyMap<number, number>>, records?: ReadonlyMap<string, ToolRecord>) {
  const entries = manager.getEntries()
  const committed = new Set(entries.flatMap(entry => entry.type === 'custom' && entry.customType === outcome && typeof entry.data === 'string' ? [entry.data] : []))
  // Index the first answer after each user entry, skipping native metadata
  // nodes. The Pi tree remains the only source for ordering and ancestry.
  const ancestry = new Map<string, { user?: string; retry?: string }>()
  const finalAnswers = new Map<string, { user: string; answer: string }>()
  const answers = new Map<string, string>()
  const choices = new Map<string, string[]>()
  for (const entry of entries) {
    const parent = entry.parentId ? ancestry.get(entry.parentId) : undefined
    let branch = parent ?? {}
    if (isUser(entry)) branch = { user: entry.id }
    if (entry.type === 'custom' && entry.customType === attempt) branch = { ...branch, retry: entry.id }
    if (entry.type === 'message' && entry.message.role === 'assistant' && branch.user && messageText(entry.message.content) && (!branch.retry || committed.has(branch.retry))) {
      finalAnswers.set(branch.user + ':' + (branch.retry ?? ''), { user: branch.user, answer: entry.id })
    }
    ancestry.set(entry.id, branch)
  }

  for (const { user, answer } of finalAnswers.values()) {
    answers.set(answer, user)
    const alternatives = choices.get(user) ?? []
    alternatives.push(answer)
    choices.set(user, alternatives)
  }
  const active = manager.getBranch()
  const manifests = attachmentManifests(manager)
  const denied = new Map(entries.flatMap((entry): Array<[string, DeniedOperation]> => {
    if (entry.type !== 'custom' || entry.customType !== deniedOperationEntry) return []
    const data = entry.data as DeniedOperation | undefined
    return data && typeof data.toolCallId === 'string' && (data.tool === 'write' || data.tool === 'edit' || data.tool === 'powershell') && typeof data.path === 'string' ? [[data.toolCallId, data]] : []
  }))
  const interrupted = new Map(operations(manager).flatMap(operation => operation.state ? [[operation.key, operation] as const] : []))
  const userFor = (response: string) => active.some(entry => entry.id === response) ? answers.get(response) : undefined
  return {
    messages: active.flatMap((entry): ChatMessage[] => {
      if (entry.type === 'custom_message' && entry.customType === worktreeNoticeEntry && typeof entry.content === 'string') {
        return [{ id: entry.id, role: 'assistant', text: '', blocks: [{ kind: 'notice', index: 0, notice: entry.content }] }]
      }
      if (entry.type !== 'message' || (entry.message.role !== 'user' && entry.message.role !== 'assistant')) return []
      const manifest = manifests.get(entry.id)
      const fullText = messageText(entry.message.content)
      const text = manifest ? fullText.slice(0, manifest.textLength) : fullText
      const attachments: ChatAttachment[] = []
      if (entry.message.role === 'user') {
        const content = entry.message.content
        const images = typeof content === 'string' ? [] : content.flatMap(block =>
          block.type === 'image' && isChatImage(block.mimeType) ? [{ mimeType: block.mimeType, data: block.data }] : [])
        let index = 0
        const documents = manifest ? documentContents(fullText, manifest.textLength, manifest.files) : []
        let document = 0
        for (const file of manifest?.files ?? []) {
          const image = file.image ? images[index++] : undefined
          const content = file.image ? undefined : documents[document++]
          attachments.push({ name: file.name, ...(image ? { image } : {}), ...(content !== undefined ? { text: content } : {}) })
        }
        for (const image of images.slice(index)) attachments.push({ name: 'Imagen adjunta', image })
      }
      const blocks = entry.message.role === 'assistant'
        ? entry.message.content.flatMap((block, index): AssistantBlock[] => {
          if (block.type === 'text' && block.text) return [{ kind: 'text', index, text: block.text }]
          if (block.type === 'thinking' && !block.redacted && block.thinking) {
            return [{ kind: 'reasoning', index, text: block.thinking, durationMs: durations?.get(entry.id)?.get(index) }]
          }
          const cut = block.type === 'toolCall' ? interrupted.get(entry.id + ':' + block.id) : undefined
          if (cut) return [{ kind: 'denied', index, tool: cut.tool, path: cut.path, interrupted: cut.state!, entry: entry.id, callId: cut.callId, ...(cut.description ? { description: cut.description } : {}) }]
          const refused = block.type === 'toolCall' ? denied.get(block.id) : undefined
          if (refused) return [{ kind: 'denied', index, tool: refused.tool, path: refused.path, ...(refused.description ? { description: refused.description } : {}) }]
          const tool = block.type === 'toolCall' ? records?.get(entry.id + ':' + block.id) : undefined
          return tool ? [{ kind: 'tool', index, entry: entry.id, tool }] : []
        }) : undefined
      if (!text && !blocks?.length && !attachments.length) return []
      const user = answers.get(entry.id)
      const alternatives = user && choices.get(user)
      return [{ id: entry.id, role: entry.message.role, text, ...(blocks ? { blocks } : {}),
        ...(attachments.length ? { attachments } : {}), ...(alternatives ? { alternatives } : {}) }]
    }),
    userFor,
    select(response: string, target: string) {
      const user = userFor(response)
      if (!user || answers.get(target) !== user) return false
      // Resume the most recent path attached to the selected answer. Ignore
      // aborted candidate branches, whose attempt marker was never committed.
      const descendants = new Set([target])
      let leaf = target
      for (const { id, parentId } of entries) {
        if (!parentId || !descendants.has(parentId)) continue
        const retry = ancestry.get(id)?.retry
        if (retry && !committed.has(retry)) continue
        descendants.add(id)
        leaf = id
      }
      manager.branch(leaf)
      manager.appendCustomEntry(selection)
      return true
    },
  }
}
