import { defineTool, type SessionManager } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { StringEnum } from '@earendil-works/pi-ai'
import { emptyTodo, readTodo, updateTodo, TODO_LIMIT, TODO_TEXT_LIMIT, todoStatuses, type TodoState } from '../src/todo'

export function todoFor(manager: SessionManager): TodoState {
  let state = emptyTodo
  for (const entry of manager.getBranch()) {
    if (entry.type === 'message' && entry.message.role === 'toolResult' && entry.message.toolName === 'todo' && !entry.message.isError) {
      state = readTodo(entry.message.details) ?? state
    }
  }
  return state
}

export function todoTool(manager: SessionManager) {
  return defineTool({
    name: 'todo', label: 'Todo', defaultActive: false,
    description: 'Optionally maintain a task list. Set replaces the entire ordered list; provide a title and items with text and status. The tool assigns IDs to new tasks and matches existing tasks by unchanged normalized text. To rename or disambiguate an existing task, use reuse with its returned ID and one-based position in items. List removed IDs in drop. Multiple tasks may be in_progress. Use clear to remove the list. Report only your own task states.',
    parameters: Type.Object({
      action: StringEnum(['set', 'clear'] as const),
      title: Type.Optional(Type.String({ maxLength: TODO_TEXT_LIMIT })),
      items: Type.Optional(Type.Array(Type.Object({ text: Type.String({ maxLength: TODO_TEXT_LIMIT }),
        status: StringEnum(todoStatuses) }, { additionalProperties: false }), { minItems: 1, maxItems: TODO_LIMIT })),
      reuse: Type.Optional(Type.Array(Type.Object({ position: Type.Integer({ description: 'One-based position in items.' }),
        id: Type.Integer({ description: 'Existing task ID returned by the tool.' }) }, { additionalProperties: false }), { maxItems: TODO_LIMIT })),
      drop: Type.Optional(Type.Array(Type.Integer(), { maxItems: TODO_LIMIT })),
    }, { additionalProperties: false }),
    async execute(_id, input, signal) {
      signal?.throwIfAborted()
      if (input.action === 'set' && (input.title === undefined || input.items === undefined)) throw Error('set requires title and items.')
      if (input.action === 'clear' && (input.reuse?.length || input.drop?.length)) throw Error('clear does not take reuse or drop.')
      const state = updateTodo(todoFor(manager), input.action === 'clear' ? { action: 'clear' } : { action: 'set', title: input.title!, items: input.items!, reuse: input.reuse, drop: input.drop })
      signal?.throwIfAborted()
      return { content: [{ type: 'text', text: JSON.stringify(state) }], details: state }
    },
  })
}
