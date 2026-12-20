/**
 * E5.1.3. Which words changed between a removed line and the added line that takes its place, to highlight them.
 * Own and small on purpose: CAS does not depend on the diff library Pi happens to install.
 */
import type { DiffRow } from './chat-contract'

export interface Part { text: string; mark?: boolean }
export type MarkedRow = DiffRow & { parts?: Part[] }
const MAX_WORDS = 300

const split = (text: string) => text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? []

function compare(before: string, after: string): [Part[], Part[]] | undefined {
  const sides = [split(before), split(after)] as const
  const [a, b] = sides.map(tokens => tokens.filter(token => token.trim())) as [string[], string[]]
  if (a.length > MAX_WORDS || b.length > MAX_WORDS) return undefined
  // Longest common sequence of words, from the end, so that walking forward keeps the first match.
  const length = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    length[i]![j] = a[i] === b[j] ? length[i + 1]![j + 1]! + 1 : Math.max(length[i + 1]![j]!, length[i]![j + 1]!)
  }
  if (!length[0]![0]) return undefined
  const kept = [new Set<number>(), new Set<number>()] as const
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { kept[0].add(i++); kept[1].add(j++) }
    else if (length[i + 1]![j]! >= length[i]![j + 1]!) i++
    else j++
  }
  return sides.map((tokens, side) => {
    let word = 0
    const marks = tokens.map(token => token.trim() ? !kept[side as 0 | 1].has(word++) : undefined)
    // Space between two changed words belongs to the change.
    const parts: Part[] = []
    tokens.forEach((token, i) => {
      const mark = marks[i] ?? (!!marks[i - 1] && !!marks[i + 1])
      const last = parts.at(-1)
      if (last && !!last.mark === mark) last.text += token
      else parts.push(mark ? { text: token, mark } : { text: token })
    })
    return parts
  }) as [Part[], Part[]]
}

export function markRows(rows: readonly DiffRow[]): MarkedRow[] {
  const marked: MarkedRow[] = rows.map(row => ({ ...row }))
  for (let at = 0; at < marked.length;) {
    if (marked[at]!.type !== 'del') { at++; continue }
    let added = at
    while (marked[added]?.type === 'del') added++
    for (let k = 0; at + k < added && marked[added + k]?.type === 'add'; k++) {
      const parts = compare(marked[at + k]!.text, marked[added + k]!.text)
      if (parts) { marked[at + k]!.parts = parts[0]; marked[added + k]!.parts = parts[1] }
    }
    at = added
  }
  return marked
}
