/**
 * E5.1.3, phase B. What the transcript says about tool calls and how consecutive ones are grouped. Pure: it only words
 * what the records hold, and never reads a command to guess what it does.
 */
import type { AssistantBlock, ChatMessage } from './chat-contract'
import type { ToolRecord, ToolStatus } from './execution-model'
import { categoryOf, classicTimeline, type TimelinePrefs } from './timeline'

export type ToolBlock = Extract<AssistantBlock, { kind: 'tool' }>
export const callKey = (call: Pick<ToolBlock, 'entry' | 'tool'>) => call.entry + ':' + call.tool.id

/** Plain text, or the file it is about, which the only call of a line shows highlighted. */
export interface Segment { text: string; file?: boolean; /** A counter of added or removed lines. */ tone?: 'add' | 'del' }

export const succeeded = (status: ToolStatus) => status === 'done' || status === 'running'

const absolute = (target: string) => /^([a-z]:)?[\\/]/i.test(target)
const baseName = (target: string) => target.slice(Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')) + 1)
/** Reads are named by the path the model gave; what was changed, by its name. */
const fileName = (tool: ToolRecord) => !tool.target ? tool.name : tool.name === 'read' && !absolute(tool.target) ? tool.target : baseName(tool.target)

type Verb = 'created' | 'edited' | 'wrote' | 'read'
const verbOf = (tool: ToolRecord): Verb | undefined => tool.name === 'read' ? 'read' : tool.name === 'edit' ? 'edited'
  : tool.name === 'write' ? tool.created === true ? 'created' : tool.created === false ? 'edited' : 'wrote' : undefined
const PAST: Record<Verb, string> = { created: 'creó', edited: 'editó', wrote: 'escribió', read: 'leyó' }
const DOING: Record<string, string> = { read: 'Leyendo', edit: 'Editando', write: 'Escribiendo' }
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Why a call is not simply done, in the words the transcript already uses for an interrupted operation. */
export const STATE: Record<Exclude<ToolStatus, 'done' | 'running'>, string> = {
  error: 'Error', blocked: 'Bloqueada', cancelled: 'Cancelada', denied: 'Denegada', unfinished: 'Sin resultado',
  'not-run': 'Interrumpido · sin ejecutar', unconfirmed: 'Interrumpido · ejecución no confirmada', unknown: 'Interrumpido · resultado desconocido',
}

/** One call on its own line. A call that did not succeed is never worded as if it had happened. */
export function callSegments(tool: ToolRecord): Segment[] {
  const done = tool.status === 'done'
  if (tool.name === 'powershell') return [{ text: tool.description || (done ? 'Ejecutó un comando' : tool.status === 'running' ? 'Ejecutando un comando' : 'Comando') }]
  if (tool.name === 'find') return [{ text: done ? 'Buscó archivos' : 'Buscando archivos' }]
  if (tool.name === 'ls') return [{ text: done ? 'Listó archivos' : 'Listando archivos' }]
  const verb = verbOf(tool)
  if (!verb) return [{ text: tool.name }]
  if (!done && !tool.target) return [{ text: (DOING[tool.name] ?? tool.name) + ' archivos' }]
  const word = !done ? DOING[tool.name]! : verb === 'read' ? 'Leído' : verb === 'created' ? 'Creado' : capital(PAST[verb])
  return [{ text: word }, { text: fileName(tool), file: true }, ...(done && tool.range ? [{ text: '(' + tool.range[0] + '–' + tool.range[1] + ')' }] : []),
    ...(done && tool.added !== undefined ? [{ text: '+' + tool.added, tone: 'add' as const }, ...(verb === 'created' ? [] : [{ text: '−' + (tool.removed ?? 0), tone: 'del' as const }])] : [])]
}

const list = (words: string[]) => words.length < 3 ? words.join(' y ') : words.slice(0, -1).join(', ') + ' y ' + words.at(-1)

/** The line of a group whose calls are all done or running. */
export function groupSegments(tools: ToolRecord[]): Segment[] {
  // While something runs, the line is about that.
  const running = tools.filter(tool => tool.status === 'running')
  const calls = running.length ? running : tools
  if (calls.length === 1) return callSegments(calls[0]!)
  if (running.length) return [{ text: 'Ejecutando herramientas' }]
  const [first] = calls
  if (first && calls.every(tool => verbOf(tool) && tool.target === first.target)) {
    return [{ text: capital(list([...new Set(calls.map(tool => PAST[verbOf(tool)!]))])) }, { text: fileName(first), file: true }]
  }
  const kinds = new Map<string, ToolRecord[]>()
  for (const tool of calls) {
    const kind = verbOf(tool) ?? tool.name
    kinds.set(kind, [...kinds.get(kind) ?? [], tool])
  }
  const parts = [...kinds].map(([kind, of]) => {
    if (kind === 'powershell') return of.length === 1 ? 'ejecutó un comando' : 'ejecutó ' + of.length + ' comandos'
    if (kind === 'find') return 'buscó archivos'
    if (kind === 'ls') return 'listó archivos'
    if (!(kind in PAST)) return 'usó ' + kind
    const files = new Set(of.map(tool => tool.target))
    return PAST[kind as Verb] + ' ' + (files.size === 1 ? fileName(of[0]!) : files.size + ' archivos')
  })
  return [{ text: capital(parts.join(', ')) }]
}

export type ReasoningBlock = Extract<AssistantBlock, { kind: 'reasoning' }>
export type ActivityItem =
  /** `more` are the reasoning blocks that followed this one and are shown as one with it. */
  | { kind: 'block'; key: string; block: Exclude<AssistantBlock, ToolBlock>; more?: ReasoningBlock[] }
  /** Consecutive calls that succeeded or are running. */
  | { kind: 'group'; key: string; calls: ToolBlock[] }
  /** A call that did not succeed keeps a line of its own, with its state. */
  | { kind: 'call'; key: string; call: ToolBlock }

/**
 * What each message shows, in order. Calls that follow one another form a group even across answers of the model, placed
 * where the first one is; whatever else happens between them ends it, shown or not: text, reasoning, a call of another
 * kind, a notice. `waiting` is the call whose authorization is on screen: its card already shows it, and it is an event that ends the group. `timeline` says what
 * is shown and grouped (E5.1.4); a call that did not succeed, a denied operation and the text are always shown.
 * Without `tools` (Chat) the calls are not part of what is drawn.
 */
export function activityItems(messages: readonly ChatMessage[], waiting?: string, timeline: TimelinePrefs = classicTimeline(), tools = true): ActivityItem[][] {
  let group: ToolBlock[] | undefined
  let reasoning: Extract<ActivityItem, { kind: 'block' }> | undefined
  const rows = timeline.rows
  const ends = () => { group = undefined; reasoning = undefined }
  return messages.map(message => {
    if (message.role !== 'assistant') { ends(); return [] }
    const items: ActivityItem[] = []
    for (const block of message.blocks ?? []) {
      if (block.kind === 'tool') {
        if (!tools || block.tool.name === 'todo' && succeeded(block.tool.status)) continue
        const key = callKey(block)
        if (key === waiting) { ends(); continue }
        const row = rows[categoryOf(block.tool.name)]
        if (!succeeded(block.tool.status)) { ends(); items.push({ kind: 'call', key, call: block }) }
        else if (!row.v) ends()
        else if (row.g && group) { reasoning = undefined; group.push(block) }
        else { reasoning = undefined; items.push({ kind: 'group', key, calls: group = [block] }); if (!row.g) group = undefined }
      } else if (block.kind === 'reasoning') {
        if (!block.text) continue
        const row = rows.reasoning
        const previous = reasoning
        ends()
        if (!row.v) continue
        if (row.g && previous) { previous.more = [...previous.more ?? [], block]; reasoning = previous }
        else { const item: Extract<ActivityItem, { kind: 'block' }> = { kind: 'block', key: block.kind + block.index, block }; items.push(item); if (row.g) reasoning = item }
      } else if (block.kind === 'notice') ends()
      else if (block.text || block.kind === 'denied') {
        ends()
        items.push({ kind: 'block', key: block.kind + block.index, block })
      }
    }
    return items
  })
}

/** Current list is derived from successful tool results in transcript order. */
export function currentTodo(messages: readonly ChatMessage[]) {
  return messages.flatMap(message => message.blocks ?? []).reduce<import('./todo').TodoState | undefined>((state, block) =>
    block.kind === 'tool' && block.tool.status === 'done' && block.tool.todo ? block.tool.todo : state, undefined)
}

/** Position immediately before the trailing tool activity of the current user turn. */
export function activityTail(messages: readonly ChatMessage[], rows: ActivityItem[][]) {
  const lastUser = messages.length - 1 - [...messages].reverse().findIndex(message => message.role === 'user')
  const tail = rows.flatMap((items, message) => message > lastUser ? items.map((item, index) => ({ item, message, index })) : [])
  let start = tail.length
  while (start > 0 && (tail[start - 1].item.kind === 'group' || tail[start - 1].item.kind === 'call')) start--
  const last = tail.at(-1)
  return { anchor: tail[start], last, host: last?.item.kind === 'group' ? last.item : undefined }
}
