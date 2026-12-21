import { currentTodo } from '../src/tool-activity'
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
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { createCatalog } from '../electron/catalog'
import { chatService } from '../electron/chat'
import { openDatabase } from '../electron/database'
import { sqliteGrantStore } from '../electron/execution-grants'
import { executionProtection } from '../electron/execution-protection'
import { localExecutionService } from '../electron/local-execution'
import { beginRun, endRun, saveTurn, sessionStats, toolRecords } from '../electron/execution-record'
import { localFolders } from '../electron/local-folders'
import { repositories } from '../electron/repositories'
import { workspaces } from '../electron/workspaces'
import { applyExecution, formatActiveTime, formatTokens, type RunRecord } from '../src/execution-model'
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

const spent = (input = 0, output = 0, cacheRead = 0, cacheWrite = 0) =>
  ({ input, output, cacheRead, cacheWrite, totalTokens: input + output + cacheRead + cacheWrite, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } })
const answer = (usage: ReturnType<typeof spent>, extra: object = {}) =>
  ({ role: 'assistant' as const, content: [{ type: 'text' as const, text: 'ok' }], api: 'openai-completions' as const, provider: 'p', model: 'm', usage, stopReason: 'stop' as const, timestamp: 1, ...extra })
const asked = { role: 'user' as const, content: 'hola', timestamp: 1 }

/** E5.1.4: the totals of a session, over Pi's own entries. */
function totals() {
  const empty = SessionManager.inMemory()
  assert.deepEqual(sessionStats(empty), { activeMs: 0, tokens: 0 }, 'Sin respuestas no se consumió nada')

  const manager = SessionManager.inMemory()
  beginRun(manager, 'a', 1)
  const user = manager.appendMessage(asked)
  // Reasoning and one-hour cache writes are parts of output and cacheWrite: they are not added again.
  manager.appendMessage(answer({ ...spent(10, 20, 30, 40), reasoning: 5, cacheWrite1h: 7 }))
  endRun(manager, 'a', 'completed', 1000)
  assert.deepEqual(sessionStats(manager), { activeMs: 1000, tokens: 100 })
  // A retry is another branch: what the discarded answer consumed and took stays, each once.
  manager.branch(user)
  beginRun(manager, 'b', 2)
  manager.appendMessage(answer(spent(1, 2)))
  endRun(manager, 'b', 'cancelled', 500)
  endRun(manager, 'b', 'cancelled', 500)
  assert.deepEqual(sessionStats(manager), { activeMs: 1500, tokens: 103 }, 'Las ramas descartadas cuentan y nada se duplica')
  // An answer that reported nothing is missing data, not zero.
  beginRun(manager, 'c', 3)
  manager.appendMessage(answer(spent(), { stopReason: 'aborted' }))
  endRun(manager, 'c', 'cancelled', 100)
  assert.deepEqual(sessionStats(manager), { activeMs: 1600, tokens: 103, tokensPartial: true })
  // A run a crash cut short has no duration, and none is made up.
  beginRun(manager, 'd', 4)
  manager.appendMessage(asked)
  assert.deepEqual(sessionStats(manager), { activeMs: 1600, activePartial: true, tokens: 103, tokensPartial: true })

  // Messages saved outside any run, as before E5.1.1, have no duration: what is recorded after them is not the whole time.
  for (const unmarked of [asked, answer(spent(1))]) {
    const older = SessionManager.inMemory()
    older.appendMessage(unmarked)
    assert.equal(sessionStats(older).activeMs, undefined, 'Sin ninguna duración registrada no hay cifra')
    beginRun(older, 'a', 1)
    older.appendMessage(asked)
    older.appendMessage(answer(spent(1)))
    endRun(older, 'a', 'completed', 300)
    assert.equal(sessionStats(older).activeMs, 300)
    assert.equal(sessionStats(older).activePartial, true)
  }
  // A run a crash cut short, with nothing else recorded, leaves no figure; the next one that ends shows a partial time.
  const crashed = SessionManager.inMemory()
  beginRun(crashed, 'a', 1)
  crashed.appendMessage(asked)
  assert.deepEqual(sessionStats(crashed), { tokens: 0 })
  beginRun(crashed, 'b', 2)
  crashed.appendMessage(asked)
  endRun(crashed, 'b', 'error', 200)
  assert.deepEqual(sessionStats(crashed), { activeMs: 200, activePartial: true, tokens: 0 })

  // An answer cut short may have reported only what it had by then: it counts, and the total is not complete.
  for (const stopReason of ['aborted', 'error'] as const) {
    const cut = SessionManager.inMemory()
    cut.appendMessage(asked)
    cut.appendMessage(answer(spent(50, 1), { stopReason }))
    assert.deepEqual(sessionStats(cut), { tokens: 51, tokensPartial: true })
  }

  const silent = SessionManager.inMemory()
  silent.appendMessage(asked)
  silent.appendMessage(answer(spent()))
  // A session from before E5.1.1 has no run marks: its time is unknown, not zero.
  assert.deepEqual(sessionStats(silent), {})
  silent.appendMessage(answer(spent(0, 0, 8)))
  assert.deepEqual(sessionStats(silent), { tokens: 8, tokensPartial: true }, 'Un campo en cero es real si la respuesta informó consumo')

  assert.deepEqual([0, 842, 1000, 215_649, 999_960, 3_200_000].map(formatTokens), ['0', '842', '1.0 k', '215.6 k', '1.0 M', '3.2 M'])
  assert.deepEqual([0, 999, 6_400, 60_000, 174_900, 3_600_000, 4_980_000].map(formatActiveTime), ['0s', '0s', '6s', '1min 0s', '2min 54s', '1h 0min', '1h 23min'])
}

/** E5.1.4: Pi's own duration of a call; what an earlier version measured only where Pi has none. */
function toolTimes() {
  const manager = SessionManager.inMemory()
  beginRun(manager, 'a', 1)
  manager.appendMessage(asked)
  const call = (id: string) => ({ type: 'toolCall' as const, id, name: 'read', arguments: { path: id } })
  const entry = manager.appendMessage(answer(spent(1), { content: [call('nueva'), call('vieja')], stopReason: 'toolUse' }))
  const result = (id: string, extra: object) => manager.appendMessage({ role: 'toolResult', toolCallId: id, toolName: 'read', content: [], isError: false, timestamp: 2, ...extra })
  result('nueva', { durationMs: 40 })
  result('vieja', {})
  saveTurn(manager, entry, new Map(), new Map([['nueva', 999], ['vieja', 70]]))
  assert.deepEqual([...toolRecords(manager).values()].map(tool => [tool.id, tool.durationMs]), [['nueva', 40], ['vieja', 70]])
}

async function main() {
  lateEvents()
  totals()
  toolTimes()
  app.disableHardwareAcceleration()
  await app.whenReady()
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cas-execution-events-test-')))
  const profile = path.join(base, 'perfil'), folder = path.join(base, 'carpeta')
  for (const dir of [profile, folder]) await mkdir(dir)
  await writeFile(path.join(folder, 'base.txt'), 'base')
  app.setPath('userData', profile)

  type Call = { name: string; args: Record<string, unknown>; reasoning?: string }
  let calls: Call[] = [], hold = false, ids = 0, held = () => {}, answered = 0
  const server = createServer(async (request, response) => {
    if (request.url === '/v1/models') return void response.end(JSON.stringify({ data: [{ id: 'fixture-chat' }] }))
    if (request.url === '/api/experimental/model-recommendations') return void response.writeHead(404).end()
    if (request.url === '/api/show') return void response.end(JSON.stringify({ capabilities: ['completion', 'thinking', 'tools'], thinking: { values: ['low', 'medium', 'high'] } }))
    if (request.url === '/api/ps') return void response.end(JSON.stringify({ models: [] }))
    let input = ''
    for await (const chunk of request) input += chunk
    const title = input.includes('Generate a short conversation title')
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const write = (delta: object, finish: string | null) => response.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat', choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n')
    const end = (delta: object, finish: string) => {
      write(delta, finish)
      // Each answer of the conversation reports the same figures: 100 of input, 30 of them cached, and 20 of output.
      if (!title) {
        answered++
        response.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat', choices: [],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_tokens_details: { cached_tokens: 30 } } }) + '\n\n')
      }
      response.end('data: [DONE]\n\n')
    }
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
    // E5.1.4: three answers of 120, and the time of the run; the durations of the calls are Pi's.
    assert.equal(answered, 3)
    assert.deepEqual(reply.stats, { activeMs: run.durationMs!, tokens: 360 })
    const saved = SessionManager.open(path.join(profile, 'pi-cas-v1', 'code', 'sessions', repo.chatFile(id)!))
    assert.deepEqual(run.turns.flatMap(turn => turn.tools.map(tool => tool.durationMs)),
      saved.getEntries().flatMap(entry => entry.type === 'message' && entry.message.role === 'toolResult' ? [entry.message.durationMs] : []))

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
    assert.deepEqual(reopened.stats, reply.stats, 'Los totales se conservan al reabrir')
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
    // The stopped run adds its time; its answer never reported, so the tokens are no longer a complete total.
    assert.deepEqual(stopped.stats, { activeMs: run.durationMs! + stopped.runs![1]!.durationMs!, tokens: 360, tokensPartial: true })

    // Chat uses the same model, and a retry is another run of the alternative shown.
    const chatId = randomUUID()
    const first = await service.chat.request({ action: 'send', id: chatId, model, effort: 'high', text: 'hola' })
    const retried = await service.chat.request({ action: 'retry', id: chatId, model, effort: 'high', response: first.messages!.at(-1)!.id! })
    assert.equal(retried.error, undefined)
    assert.equal(retried.runs!.length, 1)
    // Chat has no panel: it sends no totals.
    assert.equal(retried.stats, undefined)
    // In Code a retried answer consumed too: both are counted, and only once after choosing one.
    const codeId = randomUUID()
    const sent = await service.code.request({ action: 'send', id: codeId, model, effort: 'high', text: 'hola', scope })
    const again = await service.code.request({ action: 'retry', id: codeId, model, effort: 'high', response: sent.messages!.at(-1)!.id!, scope })
    assert.equal(again.stats!.tokens, 240)
    assert.equal(again.stats!.activeMs, sent.stats!.activeMs! + again.runs!.at(-1)!.durationMs!)
    const chosen = await service.code.request({ action: 'select', id: codeId, response: again.messages!.at(-1)!.id!, target: sent.messages!.at(-1)!.id! })
    assert.deepEqual(chosen.stats, again.stats)
    assert.notEqual(retried.runs![0]!.id, first.runs![0]!.id)
    const back = await service.chat.request({ action: 'select', id: chatId, response: retried.messages!.at(-1)!.id!, target: first.messages!.at(-1)!.id! })
    assert.deepEqual(back.runs, first.runs)
    // E5.1.4: Main says when a command really starts, after every check; a refused one never does.
    if (process.platform === 'win32') {
      const startedOf = async (mode: 'Automático' | 'Plan', command: string) => {
        calls = [{ name: 'powershell', args: { command } }]
        const from = deltas.length
        await service.code.request({ action: 'send', id: randomUUID(), model, effort: 'high', text: 'listá', scope: { ...scope, mode } })
        return deltas.slice(from).flatMap(delta => delta.kind === 'tool-started' ? ['started'] : delta.kind === 'tool' ? [delta.tool.status] : [])
      }
      assert.deepEqual(await startedOf('Automático', 'Get-ChildItem -Name'), ['running', 'started', 'done'])
      assert.deepEqual(await startedOf('Plan', 'Set-Content -Path no.txt -Value no'), ['running', 'blocked'])
    }
    // Real Pi events and result persistence using only the fixture provider.
    const todoId = randomUUID()
    const fromTodo = deltas.length
    calls = [
      { name: 'todo', args: { action: 'set', title: 'Fixture plan', items: [{ text: 'One', status: 'in_progress' }, { text: 'Two', status: 'in_progress' }] } },
      { name: 'todo', args: { action: 'set', title: 'Fixture plan', items: [{ id: 1, text: 'One', status: 'completed' }] } },
      { name: 'read', args: { path: 'nuevo.txt' } },
    ]
    const taskReply = await service.code.request({ action: 'send', id: todoId, model, effort: 'high', text: 'Plan fixture', scope: { ...scope, mode: 'Manual' } })
    assert.equal(taskReply.error, undefined)
    const taskState = currentTodo(taskReply.messages!)!
    assert.deepEqual(taskState.items.map(item => [item.id, item.status]), [[1, 'in_progress'], [2, 'in_progress']])
    const taskEvents = deltas.slice(fromTodo).filter(delta => delta.id === todoId)
    assert(!taskEvents.some(delta => delta.kind === 'approval' && delta.approval))
    const previewIndex = taskEvents.findIndex(delta => delta.kind === 'tool-preview' && delta.tool.name === 'read')
    const executionIndex = taskEvents.findIndex(delta => delta.kind === 'tool' && delta.tool.name === 'read')
    assert(previewIndex >= 0 && previewIndex < executionIndex, 'The preview comes from Pi before execution')
    assert.deepEqual(currentTodo((await service.code.request({ action: 'read', id: todoId })).messages!), taskState)
    assert.equal(taskReply.runs!.at(-1)!.turns.flatMap(turn => turn.tools).filter(tool => tool.name === 'todo' && tool.status === 'error').length, 1)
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
