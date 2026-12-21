import assert from 'node:assert/strict'
import { validateToolArguments } from '@earendil-works/pi-ai'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { todoFor, todoTool } from '../electron/todo-tool'
import { emptyTodo, updateTodo, readTodo } from '../src/todo'

const manager = SessionManager.inMemory()
const list = { action: 'set' as const, title: 'Build', items: [{ text: 'One', status: 'pending' as const }, { text: 'Two', status: 'in_progress' as const }] }
const first = updateTodo(emptyTodo, list)
assert.deepEqual(first.items.map(item => item.id), [1, 2])
assert.equal(updateTodo(first, list), first)
const second = updateTodo(first, { ...list, items: [{ text: ' one ', status: 'in_progress' }, { text: 'Two', status: 'in_progress' }] })
assert.deepEqual(second.items.map(item => [item.id, item.status]), [[1, 'in_progress'], [2, 'in_progress']])
assert.throws(() => updateTodo(second, { ...list, items: [list.items[0]!] }), /List omits existing tasks/)
assert.throws(() => updateTodo(emptyTodo, { ...list, reuse: [{ position: 1, id: 1 }] }), /Unknown task ID 1/)
assert.throws(() => updateTodo(second, { ...list, reuse: [{ position: 1, id: 99 }] }), /Unknown task ID 99.*returned by the tool/)
assert.throws(() => updateTodo(second, { ...list, reuse: [{ position: 1, id: 1 }, { position: 2, id: 1 }] }), /Duplicate task ID 1/)
assert.throws(() => updateTodo(second, { ...list, reuse: [{ position: 1, id: 1 }, { position: 1, id: 2 }] }), /Duplicate reuse position 1/)
for (const position of [0, 3, 1.5]) assert.throws(() => updateTodo(second, { ...list, reuse: [{ position, id: 1 }] }), /Invalid reuse position/)
assert.throws(() => updateTodo(second, { ...list, reuse: [{ position: 1, id: 1 }], drop: [1] }), /Task ID 1 is in drop/)
assert.throws(() => updateTodo(second, { ...list, drop: [2, 2] }), /Duplicate IDs in drop/)
assert.throws(() => updateTodo(second, { ...list, drop: [99] }), /ID 99 in drop is not in the current list/)
assert.equal(readTodo({ ...second, nextId: 1 }), undefined)
const reordered = updateTodo(second, { ...list, items: [list.items[1]!, list.items[0]!] })
assert.deepEqual(reordered.items.map(item => item.id), [2, 1])
const renamedInput = { ...list, items: [{ text: 'Two renamed', status: 'completed' }, { text: 'One renamed', status: 'in_progress' }], reuse: [{ position: 1, id: 2 }, { position: 2, id: 1 }] }
const renamed = updateTodo(second, renamedInput)
assert.deepEqual(renamed.items.map(item => [item.id, item.text]), [[2, 'Two renamed'], [1, 'One renamed']])
assert.deepEqual(updateTodo(second, { ...renamedInput, reuse: [...renamedInput.reuse].reverse() }), renamed)
assert.equal(updateTodo(renamed, renamedInput), renamed)
// Reserve the explicit identity even when another position with its old text appears first.
const mixed = updateTodo(second, { ...list, items: [list.items[0]!, { text: 'One renamed', status: 'pending' }, list.items[1]!], reuse: [{ position: 2, id: 1 }] })
assert.deepEqual(mixed.items.map(item => item.id), [3, 1, 2])
// Matching never chooses one of two possible positions or existing IDs by array order.
const ambiguous = { ...list, items: [list.items[0]!, { ...list.items[0]!, status: 'completed' as const }, list.items[1]!] }
assert.throws(() => updateTodo(second, ambiguous), /Ambiguous task text/)
const duplicates = updateTodo(emptyTodo, ambiguous)
assert.equal(updateTodo(duplicates, ambiguous), duplicates)
const ambiguousUpdate = { ...ambiguous, items: [ambiguous.items[1]!, ambiguous.items[0]!, ambiguous.items[2]!] }
assert.throws(() => updateTodo(duplicates, ambiguousUpdate), /Ambiguous task text/)
const resolved = updateTodo(duplicates, { ...ambiguousUpdate, reuse: [{ position: 1, id: 2 }] })
assert.deepEqual(resolved.items.map(item => item.id), [2, 1, 3])
const dropped = updateTodo(second, { ...list, items: [list.items[0]!], drop: [2] })
assert.equal(dropped.nextId, 3)
assert.throws(() => updateTodo(dropped, { ...list, reuse: [{ position: 1, id: 2 }] }), /Task ID 2 was removed.*Remove its reuse reference/)
assert.deepEqual(second.items.map(item => [item.id, item.text, item.status]), [[1, 'one', 'in_progress'], [2, 'Two', 'in_progress']], 'Rejected updates leave the state intact')
const clear = updateTodo(dropped, { action: 'clear' })
assert.equal(clear.items.length, 0)
assert.equal(clear.nextId, 3)
assert.equal(updateTodo(clear, { action: 'clear' }), clear)
const record = (details: unknown, isError = false) => manager.appendMessage({ role: 'toolResult', toolCallId: `call-${manager.getEntries().length}`, toolName: 'todo', content: [{ type: 'text', text: 'result' }], details, isError, timestamp: Date.now() } as never)
const root = record(first)
record(second)
record(clear, true)
record({ items: [] })
assert.deepEqual(todoFor(manager), second)
manager.branch(root)
assert.deepEqual(todoFor(manager), first)
const tool = todoTool(manager)
assert.equal(tool.name, 'todo')
assert.deepEqual(tool.parameters.properties.action.enum, ['set', 'clear'])
assert.deepEqual(tool.parameters.properties.items.items.properties.status.enum, ['pending', 'in_progress', 'completed'])
assert.deepEqual(Object.keys(tool.parameters.properties.items.items.properties).sort(), ['status', 'text'])
assert.equal(tool.parameters.properties.items.items.additionalProperties, false)
// Exact Qwen4 arguments from the successful first creation in the native session, after its two rejected calls.
const qwen = { action: 'set' as const, title: 'App de gesti\u00f3n de tareas', items: [
  { status: 'in_progress' as const, text: 'Crear estructura HTML' },
  { status: 'in_progress' as const, text: 'Crear estilos CSS con modo claro y oscuro' },
  { status: 'pending' as const, text: 'L\u00f3gica JS: CRUD, filtros, localStorage' },
  { status: 'pending' as const, text: 'Verificar archivos completos y coherentes' },
] }
const qwenManager = SessionManager.inMemory()
const qwenTool = todoTool(qwenManager)
const invented = { ...qwen, items: qwen.items.map((item, index) => ({ id: index + 1, ...item })) }
const validate = (args: typeof qwen | typeof invented) => validateToolArguments(qwenTool, { type: 'toolCall', id: 'fixture', name: 'todo', arguments: args }) as typeof qwen
assert.throws(() => validate(invented), /Validation failed.*todo/s)
assert.throws(() => updateTodo(emptyTodo, invented), /Do not include id in items/)
const created = await qwenTool.execute('fixture', validate(qwen), undefined, undefined, undefined as never)
assert.deepEqual(created.details.items.map(item => item.id), [1, 2, 3, 4])
assert.equal(created.details.revision, 1)
assert.deepEqual(todoFor(qwenManager), emptyTodo, 'Execution alone does not persist state')
// A result saved by the former schema remains readable and can be updated without migration.
const legacy = { title: qwen.title, items: qwen.items.map((item, index) => ({ id: index + 1, text: item.text, status: 'completed' as const })), nextId: 5, revision: 4 }
const legacyRoot = qwenManager.appendMessage({ role: 'toolResult', toolName: 'todo', toolCallId: 'legacy', content: [{ type: 'text', text: JSON.stringify(legacy) }], details: legacy, isError: false, timestamp: Date.now() })
assert.deepEqual(todoFor(qwenManager), legacy)
const legacyUpdate = await qwenTool.execute('rename-legacy', { ...qwen, items: qwen.items.map((item, index) => ({ text: index === 0 ? 'HTML responsive' : item.text, status: 'completed' })), reuse: [{ position: 1, id: 1 }] }, undefined, undefined, undefined as never)
assert.deepEqual(legacyUpdate.details.items.map(item => item.id), [1, 2, 3, 4])
assert.equal(legacyUpdate.details.revision, 5)
assert.deepEqual(todoFor(qwenManager), legacy)
qwenManager.appendMessage({ role: 'toolResult', toolName: 'todo', toolCallId: 'rename-legacy', content: [{ type: 'text', text: JSON.stringify(legacyUpdate.details) }], details: legacyUpdate.details, isError: false, timestamp: Date.now() })
assert.deepEqual(todoFor(qwenManager), legacyUpdate.details)
qwenManager.branch(legacyRoot)
assert.deepEqual(todoFor(qwenManager), legacy)
const controller = new AbortController()
controller.abort()
await assert.rejects(() => tool.execute('cancelled', { action: 'clear' }, controller.signal, undefined, undefined as never))
assert.deepEqual(todoFor(manager), first)
const result = await tool.execute('clear', { action: 'clear' }, undefined, undefined, undefined as never)
assert.equal(result.details.items.length, 0)
assert.deepEqual(todoFor(manager), first, 'Pi owns persistence; execute does not mutate the session')
record(result.details)
assert.deepEqual(todoFor(manager), result.details)
console.log('todo: atomic updates, stable IDs, cancellation and branch recovery passed')
