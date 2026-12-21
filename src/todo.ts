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
export type TodoUpdate = { action: 'clear' } | { action: 'set'; title: string; items: { id?: number; text: string; status: TodoStatus }[]; drop?: number[] }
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
  const explicit = new Set<number>()
  for (const item of input.items) {
    if (!item || !validText(item.text) || !validStatus(item.status)) throw Error('Invalid task text or status.')
    if (item.id !== undefined) {
      if (!existing.has(item.id)) {
        if (positive(item.id) && item.id < previous.nextId) throw Error(`Task ID ${item.id} was removed. Omit id to add it as a new task.`)
        throw Error(`Unknown task ID ${item.id}. Omit id for new tasks; the tool assigns it. For existing tasks, use an ID returned by the tool.`)
      }
      if (drop.has(item.id)) throw Error(`Task ID ${item.id} is in drop. Remove it from drop to keep the task, or omit the task from items to remove it.`)
      if (explicit.has(item.id)) throw Error(`Duplicate task ID ${item.id}. Include each existing ID only once; omit id for new tasks.`)
      explicit.add(item.id)
    }
  }
  let nextId = previous.nextId
  const used = new Set(explicit)
  const items = input.items.map(item => {
    const match = item.id === undefined ? previous.items.find(old => !used.has(old.id) && !drop.has(old.id) && normalized(old.text) === normalized(item.text)) : undefined
    const id = item.id ?? match?.id ?? nextId++
    used.add(id)
    return { id, text: item.text.trim(), status: item.status }
  })
  if (previous.items.some(item => !used.has(item.id) && !drop.has(item.id))) throw Error('List omits existing tasks. Include their IDs in drop explicitly.')
  const title = input.title.trim()
  if (title === previous.title && JSON.stringify(items) === JSON.stringify(previous.items)) return previous
  return { title, items, nextId, revision: previous.revision + 1 }
}
