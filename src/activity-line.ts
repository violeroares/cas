/**
 * E5.1.4, phase 3. What the activity line of Code says and how long it has been counting. Pure: the label comes from the
 * phase of the run and from the calls its records hold, never from reading a command to guess what it does.
 */
import type { ActiveExecutionPhase, ExecutionOutcome } from './chat-contract'
import type { ToolRecord } from './execution-model'
import { groupSegments } from './tool-activity'

/** `responding` has no label: Claude Desktop shows only the dots and the time while the answer is written. */
const PHASES: Record<ActiveExecutionPhase, string> = {
  preparing: 'Preparando worktree', initializing: 'Inicializando', connecting: 'Conectando', waiting: 'Esperando resultados',
  authorization: 'Esperando autorización', reasoning: 'Pensando', responding: '', tools: 'Ejecutando herramientas',
}

/** `running`: the calls in progress. `waiting`: an authorization is on screen, so nothing of what it asks has run yet. */
export function activityLabel(phase: ActiveExecutionPhase, running: ToolRecord[], waiting: boolean, kind: 'code' | 'chat' = 'code') {
  if (waiting || phase === 'authorization') return PHASES.authorization
  // Chat shows the dots alone while it starts and between events, as the recordings of Claude Desktop do; «Conectando» keeps its label because a local model that is not loaded makes it last.
  if (kind === 'chat' && (phase === 'initializing' || phase === 'waiting')) return ''
  if (kind === 'code' && (phase === 'reasoning' || phase === 'responding')) return PHASES[phase]
  if (kind === 'code' && phase === 'waiting' && !running.length) return ''
  return running.length ? groupSegments(running).map(part => part.text).join(' ') : PHASES[phase]
}

/** Seconds of run before its clock shows. Chat's is provisional, from the recordings of Claude Desktop. */
export const timerAfter = (kind: 'code' | 'chat') => kind === 'chat' ? 5000 : 2000

/** Whether a run in this phase has an indicator: none when it ends, and none in Chat once the answer starts to be written. */
export const hasIndicator = (kind: 'code' | 'chat', phase: ActiveExecutionPhase | ExecutionOutcome) =>
  phase !== 'completed' && phase !== 'cancelled' && phase !== 'error' && !(kind === 'chat' && phase === 'responding')

/** E5.1.4: with a tool in progress the indicator is that tool's own header, which opens its card; without one it stands alone. */
export const hostsActivity = (running: ToolRecord[]) => running.length > 0

/** When the run started and how much of it the user spent being asked, in the renderer's own clock. */
export interface ActivityClock { startedAt: number; paused?: number; pausedAt?: number }

export function pauseClock<T extends ActivityClock>(clock: T, waiting: boolean, now: number): T {
  if (waiting === (clock.pausedAt !== undefined)) return clock
  return waiting ? { ...clock, pausedAt: now } : { ...clock, paused: (clock.paused ?? 0) + now - clock.pausedAt!, pausedAt: undefined }
}

/** Only for this line: the session's «Tiempo activo» keeps counting the waits. */
export const activeElapsed = (clock: ActivityClock, now: number) => Math.max(0, (clock.pausedAt ?? now) - clock.startedAt - (clock.paused ?? 0))
