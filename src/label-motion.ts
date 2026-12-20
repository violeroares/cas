/**
 * E5.1.4. The change between two labels of the activity line, as one transition per line that always heads for the label of
 * the state that is current. The old label leaves in LEAVE_MS and the new one arrives in ENTER_MS (the approved prototype);
 * nothing is queued, so a state that is over is never shown afterwards, and no label lasts longer than its state does.
 * Pure: the component only draws what `frame` returns.
 */
export const LEAVE_MS = 66
export const ENTER_MS = 100

export interface LabelMotion {
  /** The text on screen. */
  shown: string
  /** The label of the state that is current. */
  target: string
  phase: 'idle' | 'leave' | 'enter'
  /** When the current phase started. */
  from: number
}

export interface LabelView { opacity: number; y: number; fade: number }

export const startMotion = (text: string): LabelMotion => ({ shown: text, target: text, phase: 'idle', from: 0 })

/** The state changed: the transition now heads for its label. */
export function retarget(m: LabelMotion, target: string, now: number): LabelMotion {
  if (target === m.target) return m
  if (m.phase === 'idle') {
    // Nothing to take away: a label that was empty only arrives.
    if (!m.shown) return { shown: target, target, phase: 'enter', from: now }
    return target === m.shown ? { ...m, target } : { ...m, target, phase: 'leave', from: now }
  }
  if (m.phase === 'leave') {
    // The state went back to what was leaving: it stays.
    if (target === m.shown) return { shown: target, target, phase: 'idle', from: now }
    return { ...m, target }
  }
  // Still arriving: the text that is no longer current gives way inside the same entrance, from the point it had reached.
  return { ...m, shown: target, target }
}

/** What to draw at `now`, and the transition as it stands then. */
export function frame(m: LabelMotion, now: number): { m: LabelMotion; view: LabelView } {
  if (m.phase === 'leave') {
    const elapsed = now - m.from
    if (elapsed < LEAVE_MS) {
      const p = Math.max(0, elapsed) / LEAVE_MS
      return { m, view: { opacity: 1 - .25 * p, y: -.6 * p, fade: 1 } }
    }
    m = { ...m, shown: m.target, phase: 'enter', from: m.from + LEAVE_MS }
  }
  if (m.phase === 'enter') {
    const p = Math.min(1, Math.max(0, now - m.from) / ENTER_MS)
    if (p < 1) return { m, view: { opacity: .6 + .4 * p, y: 1.1 * (1 - p), fade: 1 - p } }
    m = { ...m, phase: 'idle' }
  }
  return { m, view: { opacity: 1, y: 0, fade: 0 } }
}

/** How long until the transition ends by itself; the fallback timer for windows that get no frames is armed with it. */
export function deadline(m: LabelMotion, now: number) {
  if (m.phase === 'idle') return 0
  const elapsed = Math.max(0, now - m.from)
  return m.phase === 'leave' ? Math.max(0, LEAVE_MS - elapsed) + ENTER_MS : Math.max(0, ENTER_MS - elapsed)
}

/** Ends the transition on the current state, with no motion. */
export const settle = (m: LabelMotion): LabelMotion => ({ shown: m.target, target: m.target, phase: 'idle', from: m.from })
