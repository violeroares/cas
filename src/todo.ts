export const TODO_LIMIT = 200
export const TODO_TEXT_LIMIT = 2000
export const todoStatuses = ['pending', 'in_progress', 'completed'] as const
export type TodoStatus = typeof todoStatuses[number]
export interface TodoItem { id: number; text: string; status: TodoStatus }
export interface TodoState { title: string; items: TodoItem[]; nextId: number; revision: number }
export const emptyTodo: TodoState = { title: '', items: [], nextId: 1, revision: 0 }
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
const validText = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.length <= TODO_TEXT_LIMIT
const validStatus = (s: unknown): s is TodoStatus => todoStatuses.includes(s as TodoStatus)
export function readTodo(value: unknown): TodoState | undefined {
  if (!value || typeof value !== 'object') return
  const s = value as TodoState
  if (!positive(s.nextId) || !Number.isSafeInteger(s.revision) || s.revision < 0 || !Array.isArray(s.items) || s.items.length > TODO_LIMIT ||
      !(validText(s.title) || s.title === '' && !s.items.length)) return
  const ids = new Set<number>()
  for (const item of s.items) {
    if (!item || !positive(item.id) || item.id >= s.nextId || ids.has(item.id) || !validText(item.text) || !validStatus(item.status)) return
    ids.add(item.id)
  }
  return { title: s.title, items: s.items.map(({ id, text, status }) => ({ id, text, status })), nextId: s.nextId, revision: s.revision }
}
export type TodoUpdate = { action: 'clear' } | { action: 'set'; title: string; items: { text: string; status: unknown }[]; reuse?: { position: number; id: number }[]; drop?: number[] }
const normalized = (text: string) => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
export function updateTodo(previous: TodoState, input: TodoUpdate): TodoState {
  if (input.action === 'clear') return previous.items.length || previous.title ? { ...previous, title: '', items: [], revision: previous.revision + 1 } : previous
  if (input.action !== 'set' || !validText(input.title) || !Array.isArray(input.items) || !input.items.length || input.items.length > TODO_LIMIT) throw Error('Provide a title and a nonempty bounded list, or use clear.')
  const existing = new Map(previous.items.map(item => [item.id, item]))
  const drop = new Set(input.drop ?? [])
  if (drop.size !== (input.drop?.length ?? 0)) throw Error('Duplicate IDs in drop. Include each removed task ID only once.')
  for (const id of drop) {
    if (!existing.has(id)) throw Error(`ID ${id} in drop is not in the current list. Remove it from drop; only existing IDs can be dropped.`)
  }
  const requested = input.items.map(item => {
    if (!item || !validText(item.text) || !validStatus(item.status)) throw Error('Invalid task text or status.')
    if ('id' in item) throw Error('Do not include id in items. Use reuse to reference existing IDs.')
    return { text: item.text.trim(), status: item.status }
  })
  // Reserve all explicit identities before matching any text. Positions are one-based in the submitted list.
  const assignments = new Map<number, number>()
  const used = new Set<number>()
  for (const reference of input.reuse ?? []) {
    if (!reference || !positive(reference.position) || reference.position > input.items.length) throw Error('Invalid reuse position. Use a one-based position in items.')
    const { position, id } = reference
    if (assignments.has(position)) throw Error(`Duplicate reuse position ${position}. Reference each position only once.`)
    if (!existing.has(id)) {
      if (positive(id) && id < previous.nextId) throw Error(`Task ID ${id} was removed. Remove its reuse reference to add a new task.`)
      throw Error(`Unknown task ID ${id} in reuse. Use an existing ID returned by the tool.`)
    }
    if (drop.has(id)) throw Error(`Task ID ${id} is in drop. Remove it from drop to keep the task, or remove its reuse reference.`)
    if (used.has(id)) throw Error(`Duplicate task ID ${id} in reuse. Reference each ID only once.`)
    assignments.set(position, id)
    used.add(id)
  }
  const title = input.title.trim()
  // An exact replay is a no-op, including a list containing identical task texts.
  if (!drop.size && title === previous.title && input.items.length === previous.items.length && requested.every((item, index) => {
    const old = previous.items[index]!
    return item.text === old.text && item.status === old.status && (assignments.get(index + 1) ?? old.id) === old.id
  })) return previous

  const candidates = new Map<string, number[]>()
  for (const item of previous.items) {
    if (used.has(item.id) || drop.has(item.id)) continue
    const key = normalized(item.text)
    candidates.set(key, [...candidates.get(key) ?? [], item.id])
  }
  const positions = new Map<string, number[]>()
  requested.forEach((item, index) => {
    const position = index + 1
    if (assignments.has(position)) return
    const key = normalized(item.text)
    positions.set(key, [...positions.get(key) ?? [], position])
  })
  // Match only one-to-one text groups. Multiple possible assignments require explicit reuse.
  for (const [key, matchingPositions] of positions) {
    const ids = candidates.get(key)
    if (!ids?.length) continue
    if (ids.length !== 1 || matchingPositions.length !== 1) throw Error(`Ambiguous task text at positions ${matchingPositions.join(', ')}. Use reuse with the intended existing IDs.`)
    assignments.set(matchingPositions[0]!, ids[0]!)
    used.add(ids[0]!)
  }
  if (previous.items.some(item => !used.has(item.id) && !drop.has(item.id))) throw Error('List omits existing tasks. Include their IDs in drop explicitly, or use reuse to rename them.')
  let nextId = previous.nextId
  const items = requested.map((item, index) => ({ id: assignments.get(index + 1) ?? nextId++, ...item }))
  if (title === previous.title && JSON.stringify(items) === JSON.stringify(previous.items)) return previous
  return { title, items, nextId, revision: previous.revision + 1 }
}
