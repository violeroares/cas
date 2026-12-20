/**
 * E5.1.1. The history of runs, read from Pi's own session. Pi already keeps the calls and their results; CAS adds only
 * what Pi does not: where a run starts and ends, and how long reasoning and tools took.
 */
import type { SessionManager } from '@earendil-works/pi-coding-agent'
import { toolInput, toolOutcome, type RunOutcome, type RunRecord, type ToolRecord } from '../src/execution-model'
import { deniedOperationEntry } from './chat-branches'
import { operations } from './effect-journal'

const runEntry = 'cas.execution.run'
const endEntry = 'cas.execution.end'
const turnEntry = 'cas.execution.turn'
/** E5.1.3: what Pi's session cannot tell about a call: it only records that its result is an error. */
const callEntry = 'cas.execution.call'
type CallState = 'blocked' | 'cancelled' | 'not-run' | 'denied'
export const markCall = (manager: SessionManager, entry: string, call: string, status: CallState) => { manager.appendCustomEntry(callEntry, { entry, call, status }) }
/** Pi's assistant entry of the branch that asked for this call. */
export const askingEntry = (manager: SessionManager, call: string) => [...manager.getBranch()].reverse()
  .find(node => node.type === 'message' && node.message.role === 'assistant' && node.message.content.some(block => block.type === 'toolCall' && block.id === call))?.id

interface Start { run: string; startedAt: number }
interface End { run: string; outcome: RunOutcome; durationMs: number }
/** `entry` is Pi's assistant entry of the turn; thinking goes by content index and tools by call id. */
interface Turn { entry: string; thinking: Array<[number, number]>; tools: Array<[string, number]> }

export const beginRun = (manager: SessionManager, run: string, startedAt: number) => { manager.appendCustomEntry(runEntry, { run, startedAt } satisfies Start) }
export const endRun = (manager: SessionManager, run: string, outcome: RunOutcome, durationMs: number) => { manager.appendCustomEntry(endEntry, { run, outcome, durationMs } satisfies End) }
export function saveTurn(manager: SessionManager, entry: string, thinking: ReadonlyMap<number, number>, tools: ReadonlyMap<string, number>) {
  if (thinking.size || tools.size) manager.appendCustomEntry(turnEntry, { entry, thinking: [...thinking], tools: [...tools] } satisfies Turn)
}

const turnData = (manager: SessionManager) => new Map(manager.getEntries().flatMap((entry): Array<[string, Turn]> => {
  const data = entry.type === 'custom' && entry.customType === turnEntry ? entry.data as Turn | undefined : undefined
  return data && typeof data.entry === 'string' && Array.isArray(data.thinking) && Array.isArray(data.tools) ? [[data.entry, data]] : []
}))

/** Reasoning durations by assistant entry and content index, as the conversation shows them. */
export const thinkingDurations = (manager: SessionManager) => new Map([...turnData(manager)].map(([entry, data]) => [entry, new Map(data.thinking)]))

/** The runs of the branch on screen. Sessions from before these marks get one run per user message, without durations or outcome. */
export const runRecords = (manager: SessionManager): RunRecord[] => walk(manager).runs
/** Each call of the branch on screen, by assistant entry and call id. */
export const toolRecords = (manager: SessionManager) => walk(manager).records

function walk(manager: SessionManager) {
  const records = new Map<string, ToolRecord>()
  const marks = new Map(manager.getEntries().flatMap((entry): Array<[string, CallState]> => {
    const data = entry.type === 'custom' && entry.customType === callEntry ? entry.data as { entry: string; call: string; status: CallState } : undefined
    return data ? [[data.entry + ':' + data.call, data.status]] : []
  }))
  const session = manager.getSessionId()
  const durations = turnData(manager)
  const states = new Map(operations(manager).flatMap(operation => operation.state ? [[operation.key, operation.state] as const] : []))
  const denied = new Set(manager.getEntries().flatMap(entry => entry.type === 'custom' && entry.customType === deniedOperationEntry ? [(entry.data as { toolCallId?: string } | undefined)?.toolCallId ?? ''] : []))
  const runs: Array<RunRecord & { marked: boolean }> = []
  /** Calls whose state the journal or a denial already settled: a result does not overwrite it. */
  const settled = new Set<ToolRecord>()
  const calls = new Map<string, ToolRecord>(), inputs = new Map<ToolRecord, unknown>()
  let current: typeof runs[number] | undefined
  for (const entry of manager.getBranch()) {
    if (entry.type === 'custom' && entry.customType === runEntry) {
      const data = entry.data as Start
      runs.push(current = { id: data.run, session, startedAt: data.startedAt, turns: [], marked: true })
    } else if (entry.type === 'custom' && entry.customType === endEntry) {
      const data = entry.data as End
      const run = runs.find(item => item.id === data.run)
      if (run) Object.assign(run, { outcome: data.outcome, durationMs: data.durationMs })
    } else if (entry.type !== 'message') continue
    else if (entry.message.role === 'user') {
      if (!current || current.outcome || !current.marked && current.turns.length) runs.push(current = { id: entry.id, session, startedAt: entry.message.timestamp, turns: [], marked: false })
    } else if (entry.message.role === 'assistant' && current) {
      const timed = new Map(durations.get(entry.id)?.tools)
      const tools: ToolRecord[] = []
      for (const block of entry.message.content) {
        if (block.type !== 'toolCall') continue
        const key = entry.id + ':' + block.id
        const state = states.get(key) ?? marks.get(key) ?? (denied.has(block.id) ? 'denied' : undefined)
        const durationMs = timed.get(block.id)
        const tool: ToolRecord = { id: block.id, name: block.name, ...toolInput(block.arguments), status: state ?? 'unfinished', ...(durationMs !== undefined ? { durationMs } : {}) }
        if (state) settled.add(tool)
        tools.push(tool)
        calls.set(block.id, tool)
        inputs.set(tool, block.arguments)
        records.set(key, tool)
      }
      current.turns.push({ id: current.turns.length + 1, tools })
    } else if (entry.message.role === 'toolResult') {
      const tool = calls.get(entry.message.toolCallId)
      if (tool && !entry.message.isError) Object.assign(tool, toolOutcome(entry.message.details, tool.name, inputs.get(tool)))
      if (tool && !settled.has(tool)) tool.status = entry.message.isError ? 'error' : 'done'
    }
  }
  // A run replaced by a retry left nothing on this branch.
  return { records, runs: runs.filter(run => run.turns.length || run.outcome).map(({ marked: _marked, ...run }) => run) as RunRecord[] }
}
