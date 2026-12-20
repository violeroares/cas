/**
 * E5.1.3. What a tool printed, for the interface: partial while it runs and complete on demand. Nothing is stored here:
 * the result is the one Pi keeps in its session, redacted again with the credentials known now.
 */
import type { SessionManager } from '@earendil-works/pi-coding-agent'
import path from 'node:path'
import type { ToolResult } from '../src/chat-contract'
import { contentRows, diffRows, MAX_COPY_CHARS, newContent } from '../src/file-change'
import { redactText } from './execution-protection'
import { diffSides, exposesSecret, patchSides, textSides } from './secret-view'

const INTERVAL_MS = 500, PARTIAL_CHARS = 8_000, RESULT_CHARS = 100_000
/** Pi says in `details.truncation` whether it already left something out, by lines or by size. */
export const piTruncated = (details: unknown) => !!(details as { truncation?: { truncated?: boolean } } | undefined)?.truncation?.truncated

/** The end of each running command's output, at most twice a second, with a last one for what arrived in between. */
export function partialOutputs(secrets: readonly string[], publish: (turn: number, callId: string, text: string, truncated: boolean) => void) {
  const calls = new Map<string, { turn: number; text: string; cut: boolean; sent: string; at: number; timer?: ReturnType<typeof setTimeout> }>()
  const send = (callId: string) => {
    const call = calls.get(callId)
    if (!call) return
    call.timer = undefined
    const text = redactText(call.text, secrets)
    const truncated = call.cut || text.length > PARTIAL_CHARS
    const sent = truncated + text
    if (sent === call.sent) return
    call.sent = sent
    call.at = performance.now()
    publish(call.turn, callId, text.slice(-PARTIAL_CHARS), truncated)
  }
  const done = (callId: string) => {
    clearTimeout(calls.get(callId)?.timer)
    calls.delete(callId)
  }
  return {
    update(turn: number, callId: string, text: string, cut: boolean) {
      if (!text) return
      const call = calls.get(callId) ?? { turn, text, cut, sent: '', at: -Infinity }
      call.text = text
      call.cut = cut
      calls.set(callId, call)
      const wait = call.at + INTERVAL_MS - performance.now()
      if (wait <= 0) send(callId)
      else call.timer ??= setTimeout(send, wait, callId)
    },
    done,
    close() { for (const callId of [...calls.keys()]) done(callId) },
  }
}

/** What a write or an edit did, from what Pi keeps of the call. Nothing when that is not enough: the file is never read. */
function filePreview(tool: string, args: unknown, details: unknown, secrets: readonly string[]): ToolResult['preview'] {
  const value = details as { created?: unknown; diff?: unknown; patch?: unknown; path?: unknown; omitted?: unknown } | null | undefined
  const content = newContent(tool, args)
  const rows = tool === 'write' && value?.created === true && content !== undefined ? contentRows(redactText(content, secrets))
    : (tool === 'write' || tool === 'edit') && typeof value?.diff === 'string' ? diffRows(redactText(value.diff, secrets)) : undefined
  const named = typeof value?.path === 'string' ? value.path : (args as { path?: unknown } | null)?.path
  const shownPath = typeof named === 'string' ? path.normalize(named) : ''
  // Left out when it was made, or recognized now in what an earlier version kept. The session file is not rewritten.
  const sensitive = (tool === 'write' || tool === 'edit') && (value?.omitted === true || !!rows && exposesSecret([...textSides(content ?? ''),
    ...diffSides(typeof value?.diff === 'string' ? value.diff : ''), ...patchSides(typeof value?.patch === 'string' ? value.patch : '')], secrets))
  if (sensitive) return { path: shownPath, rows: [], omitted: true }
  if (!rows) return undefined
  const copy = content === undefined ? undefined : redactText(content, secrets)
  return { path: shownPath, ...rows,
    ...(copy === undefined ? {} : { copy: copy.slice(0, MAX_COPY_CHARS), ...(copy.length > MAX_COPY_CHARS ? { copyCut: true } : {}) }) }
}

/** The recorded result of a call of the branch on screen; nothing for a call of another branch or with no result. */
export function toolResultOf(manager: SessionManager, entry: string, callId: string, secrets: readonly string[]): ToolResult | undefined {
  const branch = manager.getBranch()
  const asks = (node: typeof branch[number]) => node.type === 'message' && node.message.role === 'assistant' &&
    node.message.content.some(block => block.type === 'toolCall' && block.id === callId)
  const at = branch.findIndex(node => node.id === entry && asks(node))
  if (at < 0) return undefined
  for (const node of branch.slice(at + 1)) {
    // Ids can repeat between turns: past another request for the same id, the result is no longer this call's.
    if (asks(node) || node.type === 'message' && node.message.role === 'user') return undefined
    if (node.type !== 'message' || node.message.role !== 'toolResult' || node.message.toolCallId !== callId) continue
    const { content, isError } = node.message
    const text = redactText(content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n'), secrets)
    const asked = branch[at]!
    const call = asked.type === 'message' && asked.message.role === 'assistant'
      ? asked.message.content.find(block => block.type === 'toolCall' && block.id === callId) : undefined
    const preview = !isError && call?.type === 'toolCall' ? filePreview(call.name, call.arguments, node.message.details, secrets) : undefined
    return { ...(preview ? { preview } : {}), text: text.slice(0, RESULT_CHARS), isError, truncated: piTruncated(node.message.details) || text.length > RESULT_CHARS, images: content.filter(block => block.type === 'image').length }
  }
  return undefined
}
