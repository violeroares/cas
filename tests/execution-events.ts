// E5.1.1: identities of session, run, turn and tool call, the tool history rebuilt from Pi's own session, and late events.
// The model is a local fixture: no inference, no credentials.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { createCatalog } from '../electron/catalog'
import { chatService } from '../electron/chat'
import { openDatabase } from '../electron/database'
import { sqliteGrantStore } from '../electron/execution-grants'
import { executionProtection } from '../electron/execution-protection'
import { localExecutionService } from '../electron/local-execution'
import { localFolders } from '../electron/local-folders'
import { repositories } from '../electron/repositories'
import { workspaces } from '../electron/workspaces'
import { applyExecution, type RunRecord } from '../src/execution-model'
import type { ChatDelta, ChatRequest } from '../src/chat-contract'

function lateEvents() {
  const first = applyExecution(undefined, { kind: 'run', run: 'a', session: 's', startedAt: 1 })!
  const running = applyExecution(first, { kind: 'tool', run: 'a', turn: 1, tool: { id: 'c', name: 'read', status: 'running' } })!
  const done = applyExecution(running, { kind: 'tool', run: 'a', turn: 1, tool: { id: 'c', name: 'read', status: 'done', durationMs: 5 } })!
  assert.deepEqual(done.turns, [{ id: 1, tools: [{ id: 'c', name: 'read', status: 'done', durationMs: 5 }] }])
  // The same call id in another turn is another call.
  assert.equal(applyExecution(done, { kind: 'tool', run: 'a', turn: 2, tool: { id: 'c', name: 'ls', status: 'running' } })!.turns.length, 2)
  // An event of another run, or one before any run, changes nothing.
  assert.equal(applyExecution(done, { kind: 'tool', run: 'old', turn: 1, tool: { id: 'c', name: 'read', status: 'error' } }), done)
  assert.equal(applyExecution(done, { kind: 'run', run: 'old', session: 's', startedAt: 0 }), done)
  assert.equal(applyExecution(undefined, { kind: 'turn', run: 'a', turn: 1 }), undefined)
}

async function main() {
  lateEvents()
  app.disableHardwareAcceleration()
  await app.whenReady()
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cas-execution-events-test-')))
  const profile = path.join(base, 'perfil'), folder = path.join(base, 'carpeta')
  for (const dir of [profile, folder]) await mkdir(dir)
  await writeFile(path.join(folder, 'base.txt'), 'base')
  app.setPath('userData', profile)

  type Call = { name: string; args: Record<string, unknown>; reasoning?: string }
  let calls: Call[] = [], hold = false, ids = 0, held = () => {}
  const server = createServer(async (request, response) => {
    if (request.url === '/v1/models') return void response.end(JSON.stringify({ data: [{ id: 'fixture-chat' }] }))
    if (request.url === '/api/show') return void response.end(JSON.stringify({ capabilities: ['completion', 'thinking', 'tools'], thinking: { values: ['low', 'medium', 'high'] } }))
    if (request.url === '/api/ps') return void response.end(JSON.stringify({ models: [] }))
    let input = ''
    for await (const chunk of request) input += chunk
    const title = input.includes('Generate a short conversation title')
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const write = (delta: object, finish: string | null) => response.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat', choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n')
    const end = (delta: object, finish: string) => { write(delta, finish); response.end('data: [DONE]\n\n') }
    const call = !title && calls.shift()
    if (call) {
      if (call.reasoning) write({ reasoning_content: call.reasoning }, null)
      end({ tool_calls: [{ index: 0, id: 'call_' + ++ids, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] }, 'tool_calls')
    } else if (!title && hold) held()
    else end({ content: 'listo' }, 'stop')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')

  const db = openDatabase(profile)
  const repo = repositories(db)
  const catalog = await createCatalog(() => {}, repo)
  const deltas: ChatDelta[] = []
  try {
    const configured = (await catalog.request({ action: 'endpoint', name: 'Fixture', kind: 'ollama', url: 'http://127.0.0.1:' + address.port + '/v1' })).catalog!
    const model = configured.models.find(item => item.modelId === 'fixture-chat')!.id
    repo.setModel(model, true)
    const open = () => {
      const execution = localExecutionService(executionProtection(profile), { grantStore: () => sqliteGrantStore(db) })
      const folders = localFolders(db, undefined, undefined, id => { execution.revokeFolder(id) })
      const spaces = workspaces(db, folders)
      const prepare = (id: string, folderIds: string[]) => execution.prepare(spaces, id, { environmentId: 'local', mode: 'local-trusted', folderIds }, false, true)
      return { execution, folders, code: chatService(profile, repo, catalog.chatModel, delta => { deltas.push(delta) }, { prepare, closeSession: execution.closeSession }, 'code'),
        chat: chatService(profile, repo, catalog.chatModel, delta => { deltas.push(delta) }) }
    }
    let service = open()
    const picked = await service.folders.select(async () => folder, async () => true)
    assert('folder' in picked)
    const scope = { folderIds: [picked.folder.selection.folderId], mode: 'Automático' as const }
    const id = randomUUID()
    const send = (text: string): ChatRequest => ({ action: 'send', id, model, effort: 'high', text, scope })

    calls = [{ name: 'write', args: { path: 'nuevo.txt', content: 'secreto-del-archivo' }, reasoning: 'Pienso antes de escribir.' }, { name: 'read', args: { path: 'no-existe.txt' } }]
    const reply = await service.code.request(send('creá y leé'))
    assert.equal(reply.error, undefined)
    const run = reply.runs!.at(-1)!
    assert.equal(run.session, id); assert.match(run.id, /^[0-9a-f-]{36}$/); assert.equal(run.outcome, 'completed')
    assert(run.durationMs! >= 0 && run.startedAt > 0)
    assert.deepEqual(run.turns.map(turn => [turn.id, turn.tools.map(tool => [tool.name, tool.target, tool.status])]),
      [[1, [['write', 'nuevo.txt', 'done']]], [2, [['read', 'no-existe.txt', 'error']]], [3, []]])
    assert(run.turns.flatMap(turn => turn.tools).every(tool => typeof tool.durationMs === 'number'))
    assert(!JSON.stringify(reply.runs).includes('secreto-del-archivo'), 'El historial no lleva el contenido escrito')

    // Every live event carries the run, and rebuilds the same history.
    const live = deltas.filter(delta => delta.run === run.id)
    assert.equal(live[0]!.kind, 'run')
    assert(deltas.every(delta => delta.kind === 'title' || delta.run === run.id))
    const rebuilt = live.reduce<RunRecord | undefined>((record, delta) => delta.kind === 'run' || delta.kind === 'turn' || delta.kind === 'tool' ? applyExecution(record, delta as never) : record, undefined)!
    assert.deepEqual(rebuilt.turns, run.turns.map(turn => ({ ...turn, tools: turn.tools })))

    // Everything comes back after a restart: the same identities, states and durations, also the reasoning one.
    const reasoning = (messages: typeof reply.messages) => messages!.flatMap(message => message.blocks ?? []).filter(block => block.kind === 'reasoning')
    assert.equal(typeof reasoning(reply.messages)[0]?.durationMs, 'number')
    service = open()
    const reopened = await service.code.request({ action: 'read', id })
    assert.deepEqual(reopened.runs, reply.runs)
    assert.deepEqual(reasoning(reopened.messages), reasoning(reply.messages))

    // Cancelling closes its own run and leaves the previous one as it was.
    hold = true
    const waiting = new Promise<void>(resolve => { held = resolve })
    const cancelled = service.code.request(send('esperá'))
    await Promise.race([waiting, cancelled.then(value => { throw new Error('La ejecución terminó antes de cancelarla: ' + value.error) })])
    await service.code.request({ action: 'stop', id })
    const stopped = await cancelled
    hold = false
    assert.deepEqual(stopped.runs!.map(item => item.outcome), ['completed', 'cancelled'])
    assert.deepEqual(stopped.runs![0], run)
    assert.notEqual(stopped.runs![1]!.id, run.id)

    // Chat uses the same model, and a retry is another run of the alternative shown.
    const chatId = randomUUID()
    const first = await service.chat.request({ action: 'send', id: chatId, model, effort: 'high', text: 'hola' })
    const retried = await service.chat.request({ action: 'retry', id: chatId, model, effort: 'high', response: first.messages!.at(-1)!.id! })
    assert.equal(retried.error, undefined)
    assert.equal(retried.runs!.length, 1)
    assert.notEqual(retried.runs![0]!.id, first.runs![0]!.id)
    const back = await service.chat.request({ action: 'select', id: chatId, response: retried.messages!.at(-1)!.id!, target: first.messages!.at(-1)!.id! })
    assert.deepEqual(back.runs, first.runs)
    console.log('E5.1.1: identidades, historial de herramientas, reapertura, cancelación, reintento y eventos tardíos OK')
  } finally {
    await catalog.close()
    db.close()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
}

void main().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1) })
