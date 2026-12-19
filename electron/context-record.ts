/**
 * E5.1.8A. The occupancy of the context comes from Pi (`getContextUsage`); CAS keeps the last one in Pi's own session,
 * on the branch it belongs to, and divides it with Pi's estimator. Nothing here counts accumulated consumption.
 */
import { getCurrentSystemMessage } from '@earendil-works/pi-ai'
import { calculateContextTokens, estimateTokens, type SessionEntry, type SessionManager } from '@earendil-works/pi-coding-agent'
import type { ContextSnapshot } from '../src/context-usage'

const contextEntry = 'cas.context'
/** Entries that change what the model sees: a measurement before one of them is out of date. */
const changesContext = (entry: SessionEntry) => ['message', 'custom_message', 'compaction', 'context_edit', 'branch_summary'].includes(entry.type)
interface Saved { model: string; tokens?: number; estimated: boolean }

/** True unless the last thing in the context is an answer whose own reported usage is that figure. */
function estimatedFigure(manager: SessionManager) {
  const last = [...manager.getBranch()].reverse().find(changesContext)
  if (last?.type !== 'message' || last.message.role !== 'assistant') return true
  const { content, usage, stopReason } = last.message
  // Reasoning is counted by the provider but is not necessarily sent again. Some servers return it without saying how
  // many tokens it took, so the block itself counts too.
  return stopReason === 'aborted' || stopReason === 'error' || !usage || !(calculateContextTokens(usage) > 0) || !!usage.reasoning ||
    content.some(block => block.type === 'thinking')
}

function parts(manager: SessionManager) {
  const { messages } = manager.buildSessionProjection()
  const current = getCurrentSystemMessage(messages)
  const { toolsAdded, toolsRemoved: _removed, ...prompt } = current ?? {} as NonNullable<typeof current>
  return {
    messages: messages.reduce((sum, message) => message.role === 'system' ? sum : sum + estimateTokens(message), 0),
    system: current ? estimateTokens(prompt as NonNullable<typeof current>) : 0,
    tools: toolsAdded?.length ? estimateTokens({ role: 'system', content: '', toolsAdded, timestamp: 0 }) : 0,
  }
}

export function contextSnapshot(manager: SessionManager, model: string, tokens: number | null | undefined, estimated = estimatedFigure(manager)): ContextSnapshot {
  return typeof tokens === 'number' && tokens > 0 ? { model, tokens, estimated, parts: parts(manager) } : { model, estimated: true }
}

export function saveContext(manager: SessionManager, model: string, tokens: number | null | undefined) {
  const { parts: _parts, ...saved } = contextSnapshot(manager, model, tokens)
  manager.appendCustomEntry(contextEntry, saved satisfies Saved)
}

/** The measurement of the branch on screen, if nothing has changed its context since. */
export function readContext(manager: SessionManager): ContextSnapshot | undefined {
  for (const entry of [...manager.getBranch()].reverse()) {
    if (changesContext(entry)) return undefined
    if (entry.type !== 'custom' || entry.customType !== contextEntry) continue
    const data = entry.data as Saved | undefined
    // A figure saved as reported is checked again with today's rule; the session is not rewritten.
    return data && typeof data.model === 'string' ?
      contextSnapshot(manager, data.model, data.tokens, !!data.estimated || estimatedFigure(manager))
      : undefined
  }
  return undefined
}
