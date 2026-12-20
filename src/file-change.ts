/**
 * E5.1.3. What a write or an edit did, read from what Pi keeps of the call: its arguments and the details of its result.
 * Pure, and never from the file as it is now.
 */
import type { DiffRow } from './chat-contract'

/**
 * The most a copy takes: the same size CAS already sets to compute a preview, so whatever could be previewed when it was
 * authorized is copied whole later. Pi does not bound what a write may hold, so without a limit one click could move any
 * amount of text to the window.
 */
export const MAX_COPY_CHARS = 1_000_000
const MAX_ROWS = 400, MAX_ROW_CHARS = 500

type Args = { content?: unknown; edits?: unknown; newText?: unknown } | null | undefined

/** The new content of the operation: the file a write holds, or what an edit puts in. */
export function newContent(tool: string, args: unknown): string | undefined {
  const value = args as Args
  if (tool === 'write') return typeof value?.content === 'string' ? value.content : undefined
  if (tool !== 'edit') return undefined
  // As the model sent them: Pi also accepts the list as JSON text, and a single replacement outside it.
  let edits: unknown = value?.edits
  if (typeof edits === 'string') { try { edits = JSON.parse(edits) } catch { edits = undefined } }
  const texts = [...(Array.isArray(edits) ? edits : []), value].flatMap(edit => {
    const text = (edit as { newText?: unknown } | null | undefined)?.newText
    return typeof text === 'string' ? [text] : []
  })
  return texts.length ? texts.map((text, i) => i < texts.length - 1 && !text.endsWith('\n') ? text + '\n' : text).join('') : undefined
}

const lines = (content: string) => { const all = content.replace(/\r\n/g, '\n').split('\n'); if (all.at(-1) === '') all.pop(); return all }
const bounded = (rows: DiffRow[], total: number): { rows: DiffRow[]; truncated?: boolean } => {
  const cut = total > MAX_ROWS || rows.some(row => row.text.length > MAX_ROW_CHARS)
  return { rows: rows.map(row => ({ ...row, text: row.text.slice(0, MAX_ROW_CHARS) })), ...(cut ? { truncated: true } : {}) }
}

/** A file that was created: every line of it, numbered. */
export function contentRows(content: string) {
  const all = lines(content)
  return bounded(all.slice(0, MAX_ROWS).map((text, i): DiffRow => ({ type: 'add', line: i + 1, text })), all.length)
}

/** Pi's display diff (`+12 text`, `-12 text`, ` 12 text`, ` ... `) as typed rows, bounded. */
export function diffRows(diff: string) {
  const all = diff ? diff.split('\n') : []
  return bounded(all.slice(0, MAX_ROWS).map((line): DiffRow => {
    const found = /^([+\- ])\s*(\d*) (.*)$/.exec(line)
    if (!found || !found[2]) return { type: 'gap', text: '…' }
    return { type: found[1] === '+' ? 'add' : found[1] === '-' ? 'del' : 'ctx', line: Number(found[2]), text: found[3]! }
  }), all.length)
}

/** How many lines a display diff adds and removes. */
export function diffCounts(diff: string) {
  const all = diff.split('\n')
  return { added: all.filter(line => /^\+\s*\d/.test(line)).length, removed: all.filter(line => /^-\s*\d/.test(line)).length }
}

/** The lines one operation added and removed. Nothing when the call does not say: an older overwrite stays without them. */
export function toolChange(tool: string, args: unknown, details: unknown): { added?: number; removed?: number } {
  const value = details as { created?: unknown; diff?: unknown; added?: unknown; removed?: unknown } | null | undefined
  if (tool === 'write' && value?.created === true) {
    const content = newContent(tool, args)
    return content === undefined ? {} : { added: lines(content).length }
  }
  if (tool !== 'write' && tool !== 'edit') return {}
  // Counted before the diff was redacted or left out; older results only have the diff.
  if (typeof value?.added === 'number' && typeof value.removed === 'number') return { added: value.added, removed: value.removed }
  return typeof value?.diff === 'string' ? diffCounts(value.diff) : {}
}
