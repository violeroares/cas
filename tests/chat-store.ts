// E5.1.1: the interface store only takes the events of the execution in progress. The real store runs with a fake bridge and
// without a DOM: React is replaced by the two hooks it uses.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import type { ChatDelta, ChatReply } from '../src/chat-contract'

async function main() {
  const bundle = await build({ entryPoints: ['src/chat-state.ts'], bundle: true, write: false, format: 'esm', plugins: [{ name: 'react', setup(builder) {
    builder.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'stub' }))
    builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const useEffect = () => {}; export const useSyncExternalStore = (_, snapshot) => snapshot()' }))
  } }] })
  let deliver: (delta: ChatDelta) => void = () => {}
  let finish: (reply: ChatReply) => void = () => {}
  // A script answers the requests of the tests that follow; without one a request waits for `finish`.
  let script: ((request: { action: string }) => Promise<ChatReply>) | undefined
  const chat = (request: { action: string }) => script ? script(request) : new Promise<ChatReply>(resolve => { finish = resolve })
  Object.assign(globalThis, { window: { desktop: { chat, code: chat, onChatDelta: (listener: typeof deliver) => { deliver = listener; return () => {} } } } })
  const store = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.text).toString('base64')) as typeof import('../src/chat-state')

  const id = 'sesion'
  const events = (run: string): ChatDelta[] => [
    { id, run, kind: 'phase', phase: 'tools' },
    { id, run, kind: 'context', context: { model: run, tokens: 1, estimated: false } },
    { id, run, kind: 'approval', approval: { token: run, tool: 'write', scope: '' } },
    { id, run, kind: 'turn', turn: 9 },
    { id, run, kind: 'tool-preview', tool: { id: 'c', name: 'write', target: 'preview.txt' } },
    { id, run, kind: 'tool-output', turn: 9, callId: 'c', text: 'parcial', truncated: false },
    { id, run, kind: 'tool', turn: 9, tool: { id: 'c', name: 'write', status: 'error' } },
    { id, run, kind: 'user', text: 'tardío' },
    { id, run, kind: 'assistant' },
    { id, run, kind: 'reasoning', index: 0, text: 'tardío' },
    { id, run, kind: 'text', index: 1, text: 'tardío' },
    { id, run, kind: 'block-end', block: { kind: 'text', index: 1, text: 'tardío' } },
  ]
  const send = () => assert(store.sendChat(id, 'modelo', 'high', 'hola'))
  const unchanged = (deltas: ChatDelta[], label: string) => {
    const before = store.useChat(id)
    for (const delta of deltas) deliver(delta)
    assert.equal(store.useChat(id), before, label)
  }

  send()
  deliver({ id, run: 'a', kind: 'run', session: id, startedAt: 1 })
  deliver({ id, run: 'a', kind: 'text', index: 0, text: 'respuesta' })
  assert.equal(store.useChat(id).messages.at(-1)!.text, 'respuesta')
  finish({ messages: [{ id: '1', role: 'assistant', text: 'respuesta' }] })
  await new Promise(resolve => setImmediate(resolve))
  unchanged(events('a'), 'Una ejecución terminada ya no modifica la conversación')

  send()
  unchanged([{ id, run: 'a', kind: 'run', session: id, startedAt: 1 }, ...events('a')], 'Antes de anunciarse la nueva ejecución')
  deliver({ id, run: 'b', kind: 'run', session: id, startedAt: 2 })
  assert.equal(store.useChat(id).execution!.run, 'b')
  unchanged([{ id, run: 'a', kind: 'run', session: id, startedAt: 1 }, ...events('a')], 'Con la nueva ejecución en curso')
  // The same events of the execution in progress do arrive.
  for (const delta of events('b')) deliver(delta)
  const now = store.useChat(id)
  assert.equal(now.execution!.phase, 'tools')
  assert.equal(now.approval!.token, 'b')
  assert.equal(now.context!.model, 'b')
  assert.equal(now.live!.turns[0]!.tools[0]!.status, 'error')
  assert.equal(now.messages.at(-1)!.text, 'tardío')
  const historyBeforePreview = now.live
  deliver({ id, run: 'b', kind: 'tool-preview', tool: { id: 'preview', name: 'read', target: 'file.txt' } })
  assert.equal(store.useChat(id).toolPreview?.target, 'file.txt')
  assert.equal(store.useChat(id).live, historyBeforePreview, 'Preparing arguments is not an execution')
  deliver({ id, run: 'b', kind: 'tool', turn: 9, tool: { id: 'preview', name: 'read', target: 'file.txt', status: 'running' } })
  assert.equal(store.useChat(id).toolPreview, undefined)
  // E5.1.3: what a command printed is held while it runs and dropped once the call ends.
  deliver({ id, run: 'b', kind: 'tool-output', turn: 9, callId: 'd', text: 'parcial', truncated: false })
  assert.deepEqual(store.useChat(id).outputs, { d: { text: 'parcial', truncated: false } })
  deliver({ id, run: 'b', kind: 'tool', turn: 9, tool: { id: 'd', name: 'powershell', status: 'done' } })
  assert.deepEqual(store.useChat(id).outputs, {})

  // E5.1.4: the clock of the line stops while an authorization is on screen, and a command starts when Main says it does.
  const approval = { token: 't', tool: 'powershell', scope: '' }
  deliver({ id, run: 'b', kind: 'approval', approval })
  assert.equal(typeof store.useChat(id).execution!.pausedAt, 'number')
  deliver({ id, run: 'b', kind: 'approval', approval: null })
  assert.equal(store.useChat(id).execution!.pausedAt, undefined)
  assert(store.useChat(id).execution!.paused! >= 0)
  assert.equal(store.useChat(id).started?.d, undefined)
  deliver({ id, run: 'b', kind: 'tool-started', turn: 9, callId: 'e' })
  assert.equal(typeof store.useChat(id).started!.e, 'number')
  deliver({ id, run: 'a', kind: 'tool-started', turn: 9, callId: 'ajena' })
  assert.equal(store.useChat(id).started!.ajena, undefined)
  deliver({ id, run: 'b', kind: 'tool', turn: 9, tool: { id: 'e', name: 'powershell', status: 'done' } })
  assert.equal(store.useChat(id).started!.e, undefined)

  // E5.1.4: the totals change when a run ends, and are kept while the next one works.
  finish({ messages: [], stats: { activeMs: 5, tokens: 7 } })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(store.useChat(id).stats, { activeMs: 5, tokens: 7 })
  send()
  assert.deepEqual(store.useChat(id).stats, { activeMs: 5, tokens: 7 })
  finish({ messages: [], stats: { activeMs: 9, tokens: 8 } })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(store.useChat(id).stats, { activeMs: 9, tokens: 8 })
  console.log('E5.1.1: el almacén de la interfaz ignora los eventos de otra ejecución OK')

  // Recovery: the text goes back to the composer only when Pi did not keep the message.
  const user = (text: string, n: number) => ({ id: 'u' + n, role: 'user' as const, text })
  const attempt = async (name: string, reply: ChatReply | Error, history: ChatReply | Error, expected: { restored: boolean; messages: number }) => {
    const target = 'recuperacion-' + name
    let restored = false
    script = request => request.action === 'read'
      ? history instanceof Error ? Promise.reject(history) : Promise.resolve(history)
      : reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)
    assert(store.sendChat(target, 'modelo', 'high', 'hola', undefined, undefined, () => { restored = true }))
    await new Promise(resolve => setTimeout(resolve, 5))
    const after = store.useChat(target)
    assert.equal(restored, expected.restored, name + ': borrador')
    assert.equal(after.messages.length, expected.messages, name + ': mensajes en pantalla')
    assert.equal(after.messages.filter(message => message.role === 'user').length, expected.messages, name + ': sin mensajes duplicados')
    script = undefined
  }
  await attempt('no-guardado', { error: 'x', persisted: false }, new Error('no se lee'), { restored: true, messages: 0 })
  await attempt('guardado', { error: 'x', persisted: true, messages: [user('hola', 1)] }, new Error('no se lee'), { restored: false, messages: 1 })
  await attempt('desconocido-con-historial', { error: 'x', messages: [user('hola', 1)] }, new Error('no se lee'), { restored: false, messages: 1 })
  await attempt('desconocido-se-lee', { error: 'x' }, { messages: [user('hola', 1)] }, { restored: false, messages: 1 })
  await attempt('desconocido-no-guardado', { error: 'x' }, { messages: [] }, { restored: true, messages: 0 })
  await attempt('desconocido-sin-lectura', { error: 'x' }, new Error('no se lee'), { restored: false, messages: 1 })
  await attempt('canal-caido-guardado', new Error('ipc'), { messages: [user('hola', 1)] }, { restored: false, messages: 1 })
  await attempt('canal-caido-no-guardado', new Error('ipc'), { messages: [] }, { restored: true, messages: 0 })
  assert.equal(store.persistedIn([user('hola', 1)], [], ' hola '), true)
  assert.equal(store.persistedIn([user('otro', 1)], [], 'hola'), false)

  // A turn without an answer is retried from its own message, which is neither added again nor lost.
  const turn = 'reintento-turno'
  let retried: unknown
  await attempt('previo', { error: 'x', persisted: true, messages: [user('hola', 1)] }, new Error('no se lee'), { restored: false, messages: 1 })
  assert(!store.retryFailedTurn(turn, 'modelo', 'high'), 'Sin mensaje guardado no hay reintento')
  script = request => { if (request.action === 'retry') retried = request; return Promise.resolve({ messages: [user('hola', 1), { id: 'a1', role: 'assistant', text: 'listo' }] }) }
  assert(store.retryFailedTurn('recuperacion-previo', 'modelo', 'high'))
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.deepEqual(retried, { action: 'retry', id: 'recuperacion-previo', user: 'u1', model: 'modelo', effort: 'high', scope: undefined })
  assert.deepEqual(store.useChat('recuperacion-previo').messages.map(message => message.role), ['user', 'assistant'], 'El mensaje no se duplica')
  assert(!store.retryFailedTurn('recuperacion-previo', 'modelo', 'high'), 'Con respuesta de texto ya no es un turno fallido')
  console.log('Recuperación y reintento de turnos sin respuesta OK')
}

void main().catch(error => { console.error(error); process.exit(1) })
