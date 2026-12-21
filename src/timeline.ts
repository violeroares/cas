/**
 * E5.1.4, phase 5. How much of a run's activity the transcript shows. It only decides what is drawn: the reasoning, the
 * events, the context and the history Pi keeps are never touched. Pure, so Main can validate the stored preference with
 * the same rules the renderer reads it with.
 */

/** Each row of the advanced settings: whether it is shown, whether consecutive entries are one line, whether it starts folded. */
export interface TimelineRow { v: boolean; g: boolean; c: boolean }
export type TimelineCategory = 'shell' | 'edits' | 'reasoning' | 'notices' | 'other' | 'comments'
export interface TimelinePrefs {
  rows: Record<TimelineCategory, TimelineRow>
  /** «Plegar mensajes largos». */
  fold: boolean
  /** «Ajustar bloques de código al ancho». */
  wrap: boolean
  /** Whether the advanced rows are open in Configuración. */
  adv: boolean
}

/** The rows in the order they are listed. `fold` says which of them have a «Colapso» switch. */
export const TIMELINE_ROWS: readonly { key: TimelineCategory; name: string; fold: boolean }[] = [
  { key: 'shell', name: 'Shell', fold: true }, { key: 'edits', name: 'Ediciones', fold: true }, { key: 'reasoning', name: 'Razonamiento', fold: true },
  { key: 'notices', name: 'Avisos', fold: false }, { key: 'other', name: 'Otras herramientas', fold: false }, { key: 'comments', name: 'Comentarios', fold: false },
]

const row = (v: boolean, g: boolean, c: boolean): TimelineRow => ({ v, g, c })
const HIDDEN = row(false, false, false), FLAT = row(true, false, false)

/** The five levels. Comentarios is not part of them: the text of the assistant is always shown. */
export const TIMELINE_LEVELS: readonly { name: string; caption: string; rows: Record<Exclude<TimelineCategory, 'comments'>, TimelineRow> }[] = [
  { name: 'Solo texto', caption: 'Ocultar toda la actividad. Mostrar solo los mensajes.',
    rows: { shell: HIDDEN, edits: HIDDEN, reasoning: HIDDEN, notices: HIDDEN, other: HIDDEN } },
  { name: 'Discreto', caption: 'Agrupar las ediciones. Ocultar el resto de la actividad.',
    rows: { shell: HIDDEN, edits: row(true, true, true), reasoning: HIDDEN, notices: HIDDEN, other: HIDDEN } },
  { name: 'Compacto', caption: 'Agrupar la actividad con los detalles contraídos.',
    rows: { shell: row(true, true, true), edits: row(true, true, true), reasoning: row(true, true, true), notices: row(true, true, false), other: row(true, true, false) } },
  { name: 'Detallado', caption: 'Expandir la salida de shell y las ediciones. Agrupar el resto de la actividad.',
    rows: { shell: FLAT, edits: FLAT, reasoning: row(true, true, true), notices: row(true, true, false), other: row(true, true, false) } },
  { name: 'Todo', caption: 'Mostrar toda la actividad por separado. Expandir la salida de shell, las ediciones y el razonamiento.',
    rows: { shell: FLAT, edits: FLAT, reasoning: FLAT, notices: FLAT, other: FLAT } },
]

/** What CAS did before this setting existed, plus the reasoning hidden: grouped, folded activity. */
export const defaultTimeline = (): TimelinePrefs => ({
  rows: { shell: row(true, true, true), edits: row(true, true, true), reasoning: row(false, true, true), notices: row(true, true, false), other: row(true, true, false), comments: row(true, false, false) },
  fold: true, wrap: false, adv: true,
})

/** What the views draw when nothing is stored for them to read: every record, as before this setting. Used by the callers that predate it. */
export const classicTimeline = (): TimelinePrefs => ({ ...defaultTimeline(), rows: { ...defaultTimeline().rows, reasoning: row(true, false, true) } })

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/**
 * A stored value, read for what it is: what is missing or wrong falls back to the default, so a damaged or old value
 * never hides something nor stops the transcript from drawing. Comentarios is always shown and never grouped; the rows
 * without «Colapso» start folded.
 */
export function timelineOf(value: unknown): TimelinePrefs {
  const base = defaultTimeline()
  if (!isRecord(value)) return base
  const stored = isRecord(value.rows) ? value.rows : {}
  const flag = (source: Record<string, unknown>, key: string, fallback: boolean) => typeof source[key] === 'boolean' ? source[key] as boolean : fallback
  for (const { key, fold } of TIMELINE_ROWS) {
    const source = isRecord(stored[key]) ? stored[key] as Record<string, unknown> : {}
    base.rows[key] = key === 'comments' ? row(true, false, false) : row(flag(source, 'v', base.rows[key].v), flag(source, 'g', base.rows[key].g), fold ? flag(source, 'c', base.rows[key].c) : false)
  }
  return { rows: base.rows, fold: flag(value, 'fold', base.fold), wrap: flag(value, 'wrap', base.wrap), adv: flag(value, 'adv', base.adv) }
}

/** A hidden row has no grouping nor folding of its own to compare. */
const signature = (r: TimelineRow, fold: boolean) => r.v ? [1, r.g ? 1 : 0, fold && r.c ? 1 : 0].join() : '0'

/** The level the rows match, or -1 («Personalizado»). */
export function timelineLevel(prefs: TimelinePrefs): number {
  return TIMELINE_LEVELS.findIndex(level => TIMELINE_ROWS.every(({ key, fold }) => key === 'comments' || signature(prefs.rows[key], fold) === signature(level.rows[key as keyof typeof level.rows], fold)))
}

/** Choosing a level sets what it shows; what it hides keeps the grouping and folding the user had left in that row. */
export function applyLevel(prefs: TimelinePrefs, index: number): TimelinePrefs {
  const level = TIMELINE_LEVELS[index]
  if (!level) return prefs
  const rows = { ...prefs.rows }
  for (const { key } of TIMELINE_ROWS) {
    if (key === 'comments') continue
    const wanted = level.rows[key]
    rows[key] = wanted.v ? { ...wanted } : { ...rows[key], v: false }
  }
  return { ...prefs, rows }
}

export const withRow = (prefs: TimelinePrefs, key: TimelineCategory, change: Partial<TimelineRow>): TimelinePrefs =>
  key === 'comments' ? prefs : { ...prefs, rows: { ...prefs.rows, [key]: { ...prefs.rows[key], ...change } } }

/** The category of a tool call: Shell, file changes, or any other tool. */
export const categoryOf = (tool: string): Exclude<TimelineCategory, 'reasoning' | 'notices' | 'comments'> => tool === 'powershell' ? 'shell' : tool === 'write' || tool === 'edit' ? 'edits' : 'other'

/** Whether a call's line starts open: its category is shown flat and without «Colapso». Other tools start folded. */
export const startsOpen = (prefs: TimelinePrefs, tool: string) => { const key = categoryOf(tool); return key !== 'other' && !prefs.rows[key].c }
/** A reasoning block starts open when its row has no «Colapso». */
export const reasoningStartsOpen = (prefs: TimelinePrefs) => !prefs.rows.reasoning.c

/** What the user toggled over how it starts: a line the user opened is open, a line the user closed after it started open is closed. */
export const isOpen = (toggled: boolean, startsOpen: boolean) => toggled !== startsOpen

/** Consecutive reasoning blocks shown as one: their texts one after another and their times added. */
export function joinReasoning(blocks: readonly { text: string; durationMs?: number; receiving?: boolean }[]) {
  const timed = blocks.filter(block => block.durationMs !== undefined)
  return {
    text: blocks.map(block => block.text).join('\n\n'),
    ...(timed.length ? { durationMs: timed.reduce((total, block) => total + block.durationMs!, 0) } : {}),
    receiving: blocks.some(block => block.receiving),
  }
}
