import { defineTool, type SessionManager } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { emptyTodo, readTodo, updateTodo, TODO_LIMIT, TODO_TEXT_LIMIT, type TodoState } from '../src/todo'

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
    description: 'Optionally maintain a task list for the current work. Set replaces the entire list; provide a title. Omit IDs for new tasks: the tool assigns and returns them. Reuse returned IDs for existing tasks, or omit an ID if its normalized text is unchanged (ignoring case and whitespace). List removed IDs in drop. Multiple tasks may be in_progress. Use clear to remove the list. Report only your own task states.',
    parameters: Type.Object({
      action: Type.Union([Type.Literal('set'), Type.Literal('clear')]),
      title: Type.Optional(Type.String({ maxLength: TODO_TEXT_LIMIT })),
      items: Type.Optional(Type.Array(Type.Object({ id: Type.Optional(Type.Integer({ description: 'Omit for new tasks; the tool assigns the ID. For existing tasks, reuse the returned ID or omit it if normalized text is unchanged.' })), text: Type.String({ maxLength: TODO_TEXT_LIMIT }),
        status: Type.Union([Type.Literal('pending'), Type.Literal('in_progress'), Type.Literal('completed')]) }), { minItems: 1, maxItems: TODO_LIMIT })),
      drop: Type.Optional(Type.Array(Type.Integer(), { maxItems: TODO_LIMIT })),
    }),
    async execute(_id, input, signal) {
      signal?.throwIfAborted()
      if (input.action === 'set' && (input.title === undefined || input.items === undefined)) throw Error('set requires title and items.')
      const state = updateTodo(todoFor(manager), input.action === 'clear' ? { action: 'clear' } : { action: 'set', title: input.title!, items: input.items!, drop: input.drop })
      signal?.throwIfAborted()
      return { content: [{ type: 'text', text: JSON.stringify(state) }], details: state }
    },
  })
}
