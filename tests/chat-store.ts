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
  const chat = () => new Promise<ChatReply>(resolve => { finish = resolve })
  Object.assign(globalThis, { window: { desktop: { chat, code: chat, onChatDelta: (listener: typeof deliver) => { deliver = listener; return () => {} } } } })
  const store = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.text).toString('base64')) as typeof import('../src/chat-state')

  const id = 'sesion'
  const events = (run: string): ChatDelta[] => [
    { id, run, kind: 'phase', phase: 'tools' },
    { id, run, kind: 'context', context: { model: run, tokens: 1, estimated: false } },
    { id, run, kind: 'approval', approval: { token: run, tool: 'write', scope: '' } },
    { id, run, kind: 'turn', turn: 9 },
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
}

void main().catch(error => { console.error(error); process.exit(1) })
