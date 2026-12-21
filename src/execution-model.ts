import { readTodo, type TodoState } from './todo'
import { toolChange } from './file-change'

/**
 * E5.1.1. What happened in a run, with an identity for each level: session, run (one send or retry), turn (one answer of
 * the model) and tool call. Shared by Main and the interface, and by any future view (Duet, Projects, subagents).
 */
export type ToolStatus = 'running' | 'done' | 'error' | 'denied' | 'not-run' | 'unconfirmed' | 'unknown'
  /** E5.1.3: a rule of CAS refused it, or the user stopped the run while it was running. */
  | 'blocked' | 'cancelled'
  /** No result was recorded and there is nothing else to say about it. */
  | 'unfinished'
/** `target` is the file or the command, never the content written. */
export interface ToolRecord { id: string; name: string; target?: string; status: ToolStatus; durationMs?: number; todo?: TodoState
  /** What the model says a command is for. */
  description?: string
  /** What `find` looked for. */
  pattern?: string
  /** `write`: whether the file was new. Unknown in calls from before this was recorded. */
  created?: boolean; /** Lines this one operation added and removed. */ added?: number; removed?: number
  /** A partial `read`: the first and last line actually returned. */
  range?: [number, number] }
/** A model is still generating arguments; no tool execution has started. */
export type ToolPreview = Pick<ToolRecord, 'id' | 'name' | 'target' | 'description' | 'pattern'>
/** `id` counts the answers of the model inside its run; a call id is only unique inside its turn. */
export interface TurnRecord { id: number; tools: ToolRecord[] }
export type RunOutcome = 'completed' | 'cancelled' | 'error'
export interface RunRecord { id: string; session: string; startedAt: number; durationMs?: number; outcome?: RunOutcome; turns: TurnRecord[] }

/**
 * E5.1.4: what a whole session consumed and took, every branch of it. A figure nobody reported is absent, never zero.
 * `tokensPartial`, `activePartial`: some of it is missing from the records, so the real total is higher.
 */
export interface SessionStats { activeMs?: number; activePartial?: boolean; tokens?: number; tokensPartial?: boolean }

export function formatTokens(tokens: number) {
  if (tokens < 1000) return String(tokens)
  const thousands = (tokens / 1000).toFixed(1)
  return Number(thousands) < 1000 ? thousands + ' k' : (tokens / 1_000_000).toFixed(1) + ' M'
}

export function formatActiveTime(ms: number) {
  const seconds = Math.floor(ms / 1000), minutes = Math.floor(seconds / 60)
  return minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'min' : minutes ? minutes + 'min ' + seconds % 60 + 's' : seconds + 's'
}

export type ExecutionEvent =
  | { kind: 'run'; run: string; session: string; startedAt: number }
  | { kind: 'turn'; run: string; turn: number }
  | { kind: 'tool'; run: string; turn: number; tool: ToolRecord }

export function toolTarget(args: unknown): string | undefined {
  const value = args as { path?: unknown; command?: unknown } | null | undefined
  const target = typeof value?.command === 'string' ? value.command : typeof value?.path === 'string' ? value.path : ''
  // A command is shown and copied whole; 20 000 characters is the most one can be and still be asked for.
  return target ? target.slice(0, typeof value?.command === 'string' ? 20_000 : 500) : undefined
}

/** What the call itself says it does, from the arguments Pi keeps. */
export function toolInput(args: unknown): Pick<ToolRecord, 'target' | 'description' | 'pattern'> {
  const value = args as { command?: unknown; description?: unknown; pattern?: unknown } | null | undefined
  const target = toolTarget(args)
  const description = typeof value?.command === 'string' && typeof value.description === 'string' ? value.description.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  const pattern = typeof value?.pattern === 'string' ? value.pattern.slice(0, 500) : ''
  return { ...(target ? { target } : {}), ...(description ? { description } : {}), ...(pattern ? { pattern } : {}) }
}

/** What CAS's own file tools recorded in the result: facts of the execution, not guesses. */
export function toolOutcome(details: unknown, name = '', args?: unknown): Pick<ToolRecord, 'created' | 'range' | 'added' | 'removed' | 'todo'> {
  if (name === 'todo') { const todo = readTodo(details); return todo ? { todo } : {} }
  const value = details as { created?: unknown; range?: unknown } | null | undefined
  const range = Array.isArray(value?.range) && value.range.length === 2 && value.range.every(Number.isInteger) ? value.range as [number, number] : undefined
  return { ...(typeof value?.created === 'boolean' ? { created: value.created } : {}), ...(range ? { range } : {}), ...toolChange(name, args, details) }
}

/** The live record of one run. An event of any other run, earlier or later, leaves it untouched. */
export function applyExecution(current: RunRecord | undefined, event: ExecutionEvent): RunRecord | undefined {
  if (event.kind === 'run') return current ?? { id: event.run, session: event.session, startedAt: event.startedAt, turns: [] }
  if (!current || current.id !== event.run) return current
  const turn = current.turns.find(item => item.id === event.turn) ?? { id: event.turn, tools: [] }
  let tools = turn.tools
  if (event.kind === 'tool') {
    const known = tools.some(tool => tool.id === event.tool.id)
    tools = known ? tools.map(tool => tool.id === event.tool.id ? event.tool : tool) : [...tools, event.tool]
  }
  const next = { ...turn, tools }
  return { ...current, turns: current.turns.includes(turn) ? current.turns.map(item => item === turn ? next : item) : [...current.turns, next] }
}
