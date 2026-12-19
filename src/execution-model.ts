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
export interface ToolRecord { id: string; name: string; target?: string; status: ToolStatus; durationMs?: number }
/** `id` counts the answers of the model inside its run; a call id is only unique inside its turn. */
export interface TurnRecord { id: number; tools: ToolRecord[] }
export type RunOutcome = 'completed' | 'cancelled' | 'error'
export interface RunRecord { id: string; session: string; startedAt: number; durationMs?: number; outcome?: RunOutcome; turns: TurnRecord[] }

export type ExecutionEvent =
  | { kind: 'run'; run: string; session: string; startedAt: number }
  | { kind: 'turn'; run: string; turn: number }
  | { kind: 'tool'; run: string; turn: number; tool: ToolRecord }

export function toolTarget(args: unknown): string | undefined {
  const value = args as { path?: unknown; command?: unknown } | null | undefined
  const target = typeof value?.command === 'string' ? value.command : typeof value?.path === 'string' ? value.path : ''
  return target ? target.slice(0, 500) : undefined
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
