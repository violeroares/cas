/**
 * E4.4.6. What happened to every operation of a Code session that can change something, kept in Pi's own session so a
 * closed or killed CAS can tell the truth on reopen. Nothing here runs a tool or touches the project.
 *
 * Order of persistence: Pi saves the model's request, CAS saves `start` (flushed to disk) and only then the operation
 * runs; `end` is saved when the tool returned without being interrupted, before Pi saves the result.
 */
import { closeSync, fsyncSync, openSync } from 'node:fs'
import type { SessionEntry, SessionManager } from '@earendil-works/pi-coding-agent'
import { UNCONFIRMED_MESSAGE } from './windows-job-execution'

const runEntry = 'cas.effect.run'
const startEntry = 'cas.effect.start'
const endEntry = 'cas.effect.end'
const skippedEntry = 'cas.effect.skipped'
const resolvedEntry = 'cas.effect.resolved'
const unconfirmedEntry = 'cas.effect.unconfirmed'
export const effectNoticeEntry = 'cas.effect.notice'

export type Interrupted = 'not-run' | 'unconfirmed' | 'unknown'
export type EffectTool = 'write' | 'edit' | 'powershell'
export interface Operation {
  /** Pi's assistant entry and the provider's call id: ids alone can repeat between turns. */
  key: string
  callId: string
  entryId: string
  tool: EffectTool
  /** File path, or the command. */
  path: string
  description?: string
  /** Absent when the result is recorded. */
  state?: Interrupted
  /** A verified read: it can be interrupted, but repeating it changes nothing. */
  readonly: boolean
  /** What the operation touches, to recognize it again. Empty for operations saved without it. */
  targets: string[]
  /** The result is missing from the session, so Pi would invent an empty one. */
  orphan: boolean
  /** A later authorized run of the same operation finished. */
  resolved: boolean
}

const effectTool = (name: string): name is EffectTool => name === 'write' || name === 'edit' || name === 'powershell'
const custom = <T>(entry: SessionEntry, type: string) => entry.type === 'custom' && entry.customType === type ? entry.data as T : undefined

/** Every operation of the session, on every branch: what matters happened on disk, whichever answer is on screen. */
export function operations(manager: SessionManager): Operation[] {
  const entries = manager.getEntries()
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  /** The operation a mark or a result belongs to: the nearest answer above it that asked for that call. A stop leaves an empty answer in between. */
  const keyOf = (entry: SessionEntry, callId: string) => {
    for (let node: SessionEntry | undefined = entry; node; node = node.parentId ? byId.get(node.parentId) : undefined) {
      if (node.type === 'message' && node.message.role === 'assistant' && node.message.content.some(block => block.type === 'toolCall' && block.id === callId)) return node.id + ':' + callId
    }
    return undefined
  }
  const tracked = (entry: SessionEntry) => {
    for (let node: SessionEntry | undefined = entry; node; node = node.parentId ? byId.get(node.parentId) : undefined) {
      if (node.type === 'custom' && node.customType === runEntry) return true
    }
    return false
  }
  const starts = new Map<string, { targets: string[]; readonly: boolean }>(), ends = new Set<string>(), skipped = new Set<string>(), results = new Set<string>()
  const resolved = new Set<string>(), unconfirmed = new Set<string>()
  // Pi's result for a call it never ran because the run was stopped. With a start mark it means something else, and the mark wins.
  const aborted = new Set<string>()
  // A recorded «the supervisor did not confirm» is not a result, also in sessions saved before it stopped getting an end mark.
  const unreported = new Set<string>()
  for (const entry of entries) {
    for (const key of custom<{ keys?: string[] }>(entry, resolvedEntry)?.keys ?? []) resolved.add(key)
    const start = custom<{ callId?: string; targets?: string[]; readonly?: boolean }>(entry, startEntry)
    const startKey = start?.callId ? keyOf(entry, start.callId) : undefined
    if (startKey) starts.set(startKey, { targets: start!.targets ?? [], readonly: !!start!.readonly })
    const end = custom<{ callId?: string }>(entry, endEntry)
    const endKey = end?.callId ? keyOf(entry, end.callId) : undefined
    if (endKey) ends.add(endKey)
    for (const callId of custom<{ callIds?: string[] }>(entry, skippedEntry)?.callIds ?? []) { const key = keyOf(entry, callId); if (key) skipped.add(key) }
    for (const callId of custom<{ callIds?: string[] }>(entry, unconfirmedEntry)?.callIds ?? []) { const key = keyOf(entry, callId); if (key) unconfirmed.add(key) }
    if (entry.type === 'message' && entry.message.role === 'toolResult') {
      const key = keyOf(entry, entry.message.toolCallId)
      if (!key) continue
      results.add(key)
      if (entry.message.isError && entry.message.content.some(block => block.type === 'text' && block.text === 'Operation aborted')) aborted.add(key)
      if (entry.message.isError && entry.message.content.some(block => block.type === 'text' && block.text.endsWith(UNCONFIRMED_MESSAGE))) unreported.add(key)
    }
  }
  return entries.flatMap(entry => {
    if (entry.type !== 'message' || entry.message.role !== 'assistant') return []
    // Pi never runs the tools of an answer that was cut while it was being generated.
    if (entry.message.stopReason === 'aborted' || entry.message.stopReason === 'error') return []
    return entry.message.content.flatMap((block): Operation[] => {
      if (block.type !== 'toolCall' || !effectTool(block.name)) return []
      const key = entry.id + ':' + block.id
      const args = block.arguments as { path?: unknown; command?: unknown; description?: unknown }
      const start = starts.get(key), result = results.has(key)
      const state: Interrupted | undefined = start ? ends.has(key) && result && !unreported.has(key) ? undefined : 'unknown'
        : skipped.has(key) || (aborted.has(key) && tracked(entry)) ? 'not-run' : unconfirmed.has(key) ? 'unconfirmed' : result ? undefined : tracked(entry) ? 'not-run' : 'unconfirmed'
      const target = block.name === 'powershell' ? args.command : args.path
      const description = typeof args.description === 'string' ? args.description.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
      return [{ key, callId: block.id, entryId: entry.id, tool: block.name, path: typeof target === 'string' ? target : '', ...(description ? { description } : {}),
        ...(state ? { state } : {}), readonly: !!start?.readonly, targets: start?.targets ?? [], orphan: !result, resolved: resolved.has(key) }]
    })
  })
}

/** Operations that may have changed something and were never confirmed or repeated to completion. */
export const unresolved = (manager: SessionManager) => operations(manager)
  .filter(operation => (operation.state === 'unknown' || operation.state === 'unconfirmed') && !operation.readonly && !operation.resolved)

export const beginTrackedRun = (manager: SessionManager) => { manager.appendCustomEntry(runEntry, { version: 1 }) }

/** Called right before the operation runs. It is on disk when this returns, so a power cut cannot lose the mark and keep the effect. */
export function startOperation(manager: SessionManager, callId: string, targets: string[], readonly: boolean) {
  manager.appendCustomEntry(startEntry, { callId, targets, readonly })
  const file = manager.getSessionFile()
  if (!file) return
  const handle = openSync(file, 'r+')
  try { fsyncSync(handle) } finally { closeSync(handle) }
}
export const endOperation = (manager: SessionManager, callId: string) => { manager.appendCustomEntry(endEntry, { callId }) }
export const skipOperations = (manager: SessionManager, callIds: string[]) => { if (callIds.length) manager.appendCustomEntry(skippedEntry, { callIds }) }
export const resolveOperations = (manager: SessionManager, keys: string[]) => { if (keys.length) manager.appendCustomEntry(resolvedEntry, { keys }) }

const truth: Record<Interrupted, string> = {
  'not-run': 'Interrupted before it started: it did not run.',
  unconfirmed: 'Interrupted: there is no record of whether it ran. Do not assume it did or did not.',
  unknown: 'Interrupted after it started: the result is unknown and it may have been applied partially or completely. Stopping it did not undo anything.',
}

/**
 * Tells the model the truth before it continues, once: the missing results of the last answer (instead of Pi's empty
 * synthetic one) and a notice for the unconfirmed operations this branch has not been told about. Idempotent.
 */
export function prepareRecovery(manager: SessionManager) {
  const all = operations(manager)
  let branch = manager.getBranch()
  const last = branch.map(entry => entry.type === 'message' && (entry.message.role === 'assistant' || entry.message.role === 'user') ? entry : undefined).filter(Boolean).at(-1)
  if (last?.type === 'message' && last.message.role === 'assistant' && last.message.stopReason !== 'aborted' && last.message.stopReason !== 'error') {
    const answered = new Set(branch.flatMap(entry => entry.type === 'message' && entry.message.role === 'toolResult' ? [entry.message.toolCallId] : []))
    for (const block of last.message.content) {
      if (block.type !== 'toolCall' || answered.has(block.id)) continue
      const operation = all.find(item => item.key === last.id + ':' + block.id)
      // The state is recorded before the result exists, so adding the result never makes the operation look completed.
      if (operation?.state === 'not-run') skipOperations(manager, [block.id])
      else if (operation?.state === 'unconfirmed') manager.appendCustomEntry(unconfirmedEntry, { callIds: [block.id] })
      manager.appendMessage({ role: 'toolResult', toolCallId: block.id, toolName: block.name, isError: true, timestamp: Date.now(),
        content: [{ type: 'text', text: operation?.state ? truth[operation.state] : 'Interrupted: there is no result.' }] })
    }
    branch = manager.getBranch()
  }
  const told = new Set(branch.flatMap(entry => entry.type === 'custom_message' && entry.customType === effectNoticeEntry ? (entry.details as { keys?: string[] } | undefined)?.keys ?? [] : []))
  const pending = unresolved(manager).filter(operation => !told.has(operation.key))
  if (!pending.length) return
  manager.appendCustomMessageEntry(effectNoticeEntry, 'CAS notice. These operations were interrupted and have no confirmed result. First verify the real state with read-only operations. Do not repeat them blindly and do not report them as successful.\n' +
    pending.map(operation => `- ${operation.tool}: ${operation.path.slice(0, 500)} — ${truth[operation.state!]}`).join('\n'), false, { keys: pending.map(operation => operation.key) })
}

/** Two operations are the same one when they share any target: the same file, the same Git or test run, or the same command written differently. */
export const sameTargets = (first: readonly string[], second: readonly string[]) => first.some(target => second.includes(target))
