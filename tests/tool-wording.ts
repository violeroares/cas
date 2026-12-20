import assert from 'node:assert/strict'
import { activityItems, groupSegments, type ActivityItem, type ToolBlock } from '../src/tool-activity'
import type { AssistantBlock, ChatMessage } from '../src/chat-contract'

// Wording and grouping.
const call = (id: string, name: string, extra: Partial<ToolBlock['tool']> = {}): ToolBlock => ({ kind: 'tool', index: 0, entry: 'e', tool: { id, name, status: 'done', ...extra } })
const line = (...tools: ToolBlock[]) => groupSegments(tools.map(block => block.tool)).map(part => part.text).join(' ')
assert.equal(line(call('1', 'write', { target: 'a/p.txt', created: true }), call('2', 'read', { target: 'a/p.txt' })), 'Creó y leyó p.txt')
assert.equal(line(call('1', 'edit', { target: 'a.ts' }), call('2', 'edit', { target: 'b.ts' }), call('3', 'write', { target: 'c.ts', created: true }), call('4', 'powershell'), call('5', 'powershell')),
  'Editó 2 archivos, creó c.ts, ejecutó 2 comandos')
assert.equal(line(call('1', 'find'), call('2', 'ls')), 'Buscó archivos, listó archivos')
assert.equal(line(call('1', 'write', { target: 'viejo.txt' })), 'Escribió viejo.txt')
assert.equal(line(call('1', 'read', { target: 'x' }), call('2', 'powershell', { status: 'running' })), 'Ejecutando un comando')
const answer = (id: string, ...blocks: AssistantBlock[]): ChatMessage => ({ id, role: 'assistant', text: '', blocks })
const failed = call('3', 'read', { target: 'roto', status: 'error' })
const items = activityItems([answer('m1', { kind: 'text', index: 0, text: 'voy' }, call('1', 'read')), answer('m2', call('2', 'read'), failed),
  answer('m3', call('4', 'ls'), { kind: 'reasoning', index: 1, text: 'pienso' }, call('5', 'ls'))])
const shape = (list: ActivityItem[]) => list.map(item => item.kind === 'group' ? 'grupo:' + item.calls.map(block => block.tool.id).join('+') : item.kind === 'call' ? 'sola:' + item.call.tool.id : item.block.kind)
assert.deepEqual(items.map(shape), [['text', 'grupo:1+2'], ['sola:3'], ['grupo:4', 'reasoning', 'grupo:5']], 'Cada llamada aparece una sola vez')
// The call waiting for authorization is left to its card, whatever the tool; the rest of its group stays.
for (const name of ['write', 'edit', 'powershell']) {
  const messages = [answer('m1', call('1', 'read'), call('2', name, { status: 'running' }), call('3', 'ls'))]
  const before = JSON.stringify(messages)
  const waiting = messages[0]!.blocks![1] as ToolBlock
  assert.deepEqual(activityItems(messages, waiting.entry + ':' + waiting.tool.id).map(shape), [['grupo:1+3']], name)
  assert.deepEqual(activityItems(messages).map(shape), [['grupo:1+2+3']], 'Resuelta la autorización, vuelve con su estado')
  assert.equal(JSON.stringify(messages), before, 'El historial no cambia')
}
console.log('E5.1.3 B: textos, grupos y cada llamada una sola vez OK')
