import { activityItems, callSegments } from '../src/tool-activity'
// E5.1.3 (phase A): the data of each tool call, live and reopened: order, one block per call, real states, partial
// output and results on demand. The model is a local fixture: no inference and no real credentials.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { createCatalog } from '../electron/catalog'
import { chatService } from '../electron/chat'
import { validChatRequest } from '../electron/chat-ipc'
import { openDatabase } from '../electron/database'
import { sqliteGrantStore } from '../electron/execution-grants'
import { executionProtection } from '../electron/execution-protection'
import { localExecutionService } from '../electron/local-execution'
import { localFolders } from '../electron/local-folders'
import { repositories } from '../electron/repositories'
import { workspaces } from '../electron/workspaces'
import type { AssistantBlock, ChatApproval, ChatDelta, ChatMessage, ChatReply, ChatRequest, CodePermissionMode } from '../src/chat-contract'

const SECRET = 'SECRETO-DE-PRUEBA-123'
/** A credential CAS itself protects (an environment variable with a key's name), so both redactions know it. */
const SPLIT_SECRET = 'CLAVE-PARTIDA-QWZX-987654'
process.env.CAS_PRUEBA_API_KEY = SPLIT_SECRET
type ToolBlock = Extract<AssistantBlock, { kind: 'tool' }>
const blocksOf = (messages: ChatMessage[] | undefined) => (messages ?? []).flatMap(message => message.blocks ?? [])
const toolBlocks = (messages: ChatMessage[] | undefined) => blocksOf(messages).filter((block): block is ToolBlock => block.kind === 'tool')
const summary = (messages: ChatMessage[] | undefined) => blocksOf(messages).map(block =>
  block.kind === 'tool' ? `${block.tool.name}:${block.tool.status}` : block.kind === 'denied' ? `${block.tool}:denegada${block.interrupted ? ':' + block.interrupted : ''}` : block.kind)

async function main() {
  app.disableHardwareAcceleration()
  await app.whenReady()
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cas-tool-activity-test-')))
  const profile = path.join(base, 'perfil'), folder = path.join(base, 'carpeta')
  for (const dir of [profile, folder]) await mkdir(dir)
  await writeFile(path.join(folder, 'base.txt'), 'contenido base con ' + SECRET)
  // «lento» reads until the test lets it go or the run is stopped; «terco» finishes its read even when stopped.
  for (const name of ['lento.txt', 'terco.txt']) await writeFile(path.join(folder, name), 'contenido ' + name)
  const reads: string[] = []
  let started = (_: string) => {}, release = () => {}, holdModel: Promise<void> | undefined, modelRequests = 0
  app.setPath('userData', profile)

  type Call = { name: string; args: Record<string, unknown> }
  type Turn = { reasoning?: string; text?: string; calls: Call[] }
  let turns: Turn[] = [], ids = 0
  const server = createServer(async (request, response) => {
    if (request.url === '/v1/models') return void response.end(JSON.stringify({ data: [{ id: 'fixture-chat' }] }))
    if (request.url === '/api/experimental/model-recommendations') return void response.writeHead(404).end()
    if (request.url === '/api/show') return void response.end(JSON.stringify({ capabilities: ['completion', 'thinking', 'tools'], thinking: { values: ['low', 'medium', 'high'] } }))
    if (request.url === '/api/ps') return void response.end(JSON.stringify({ models: [] }))
    let input = ''
    for await (const chunk of request) input += chunk
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const write = (delta: object, finish: string | null = null) => response.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat', choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n')
    if (!input.includes('Generate a short conversation title')) modelRequests++
    const turn = !input.includes('Generate a short conversation title') && turns.shift()
    if (turn) {
      if (turn.reasoning) write({ reasoning_content: turn.reasoning })
      if (turn.text) write({ content: turn.text })
      write({ tool_calls: turn.calls.map((call, index) => ({ index, id: 'call_' + ++ids, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })) }, 'tool_calls')
    } else write({ content: 'listo' }, 'stop')
    response.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')

  const db = openDatabase(profile)
  const repo = repositories(db)
  const catalog = await createCatalog(() => {}, repo)
  const deltas: { at: number; delta: ChatDelta }[] = []
  let decide = true, onDelta = (_: ChatDelta) => {}
  try {
    const configured = (await catalog.request({ action: 'endpoint', name: 'Fixture', kind: 'ollama', url: 'http://127.0.0.1:' + address.port + '/v1' })).catalog!
    const model = configured.models.find(item => item.modelId === 'fixture-chat')!.id
    repo.setModel(model, true)
    const open = () => {
      const protection = executionProtection(profile)
      const execution = localExecutionService(protection, { grantStore: () => sqliteGrantStore(db) })
      const folders = localFolders(db, undefined, undefined, id => { execution.revokeFolder(id) })
      const spaces = workspaces(db, folders)
      const prepare = async (id: string, folderIds: string[]) => {
        const prepared = await execution.prepare(spaces, id, { environmentId: 'local', mode: 'local-trusted', folderIds }, false, true)
        const tools = prepared.tools.map(tool => tool.name !== 'read' ? tool : { ...tool, execute: async (callId: string, args: any, signal: AbortSignal | undefined, ...rest: any[]) => {
          reads.push(args.path)
          let stopped = false
          if (args.path === 'lento.txt' || args.path === 'terco.txt') {
            const waiting = new Promise<void>(resolve => { release = resolve; signal?.addEventListener('abort', () => { stopped = true; resolve() }, { once: true }) })
            started(args.path)
            await waiting
          }
          return (tool.execute as any)(callId, args, stopped && args.path === 'terco.txt' ? undefined : signal, ...rest)
        } })
        return { ...prepared, tools: tools as never as typeof prepared.tools }
      }
      const resolveModel: typeof catalog.chatModel = async (...args) => { await holdModel; return catalog.chatModel(...args) }
      const access = { prepare,
        closeSession: execution.closeSession, secrets: async () => [SECRET, ...await protection.secrets()] }
      const listen = (kind: 'chat' | 'code') => (delta: ChatDelta) => {
        deltas.push({ at: performance.now(), delta })
        if (delta.kind === 'approval' && delta.approval) void (kind === 'code' ? code : chat).request({ action: 'approve', id: delta.id, token: delta.approval.token, accept: decide })
        onDelta(delta)
      }
      const code = chatService(profile, repo, resolveModel, listen('code'), access, 'code')
      const chat = chatService(profile, repo, resolveModel, listen('chat'), access)
      return { execution, folders, code, chat }
    }
    let service = open()
    const picked = await service.folders.select(async () => folder, async () => true)
    assert('folder' in picked)
    const send = (id: string, mode: CodePermissionMode, text = 'hacelo'): ChatRequest =>
      ({ action: 'send', id, model, effort: 'high', text, scope: { folderIds: [picked.folder.selection.folderId], mode } as never })
    const resultOf = (id: string, block: ToolBlock, kind: 'code' | 'chat' = 'code') => service[kind].request({ action: 'result', id, entry: block.entry, callId: block.tool.id })
    /** What the interface would hold: the last version of each block of each answer of the live run. */
    const liveBlocks = () => {
      const blocks = new Map<string, AssistantBlock>()
      let answer = 0
      for (const { delta } of deltas) {
        if (delta.kind === 'assistant') answer++
        if (delta.kind === 'block-end' && (delta.block.kind === 'tool' || delta.block.kind === 'denied')) blocks.set(answer + ':' + delta.block.index, delta.block)
      }
      return [...blocks.values()]
    }
    const toolEvents = () => new Map(deltas.flatMap(({ delta }) => delta.kind === 'tool' ? [[delta.turn + ':' + delta.tool.id, delta.tool.status] as const] : []))

    // Reasoning, text and calls keep their order; each call is one block; partial output arrives redacted and paced.
    const id = randomUUID()
    turns = [{ reasoning: 'Primero miro.', text: 'Voy a mirar.', calls: [{ name: 'read', args: { path: 'base.txt' } }, { name: 'read', args: { path: 'no-existe.txt' } }] },
      { calls: [{ name: 'powershell', args: { command: `Write-Output 'uno ${SECRET}'; Start-Sleep -Milliseconds 900; Write-Output 'dos'; Start-Sleep -Milliseconds 900; Write-Output 'tres'` } }] }]
    const reply = await service.code.request(send(id, 'Automático'))
    assert.equal(reply.error, undefined)
    const expected = ['reasoning', 'text', 'read:done', 'read:error', 'powershell:done', 'text']
    assert.deepEqual(summary(reply.messages), expected)
    assert.deepEqual(toolBlocks(reply.messages).map(block => block.tool.id), ['call_1', 'call_2', 'call_3'])
    assert.deepEqual(liveBlocks(), toolBlocks(reply.messages), 'Lo que se vio en vivo es lo que queda')
    const partial = deltas.flatMap(({ at, delta }) => delta.kind === 'tool-output' ? [{ at, ...delta }] : [])
    assert(partial.length >= 2 && partial.every(item => item.callId === 'call_3'), 'Parciales: ' + partial.length)
    assert(partial.every((item, i) => !i || item.at - partial[i - 1]!.at >= 450))
    assert(partial.at(-1)!.text.includes('uno') && !JSON.stringify(partial).includes(SECRET))
    assert(!JSON.stringify(reply.messages?.map(message => message.blocks?.filter(block => block.kind === 'tool'))).includes('contenido base'), 'El historial no lleva resultados')

    // Results on demand: of this session, this branch and this call, without credentials.
    const [read, missing, shell] = toolBlocks(reply.messages) as [ToolBlock, ToolBlock, ToolBlock]
    const shown = await resultOf(id, read)
    assert(shown.result!.text.startsWith('contenido base con ') && !shown.result!.text.includes(SECRET))
    assert.equal((await resultOf(id, missing)).result!.isError, true)
    assert((await resultOf(id, shell)).result!.text.includes('tres'))
    for (const wrong of [{ ...read, entry: shell.entry }, { ...read, entry: 'ffffffff' }, { ...read, tool: { ...read.tool, id: 'call_99' } }]) {
      assert((await resultOf(id, wrong as ToolBlock)).error)
    }
    assert((await resultOf(randomUUID(), read)).error)
    assert((await resultOf(id, read, 'chat')).error, 'Una sesión de Code no se lee desde Chat')
    assert(validChatRequest({ action: 'result', id, entry: read.entry, callId: read.tool.id }, 'code'))
    assert(!validChatRequest({ action: 'result', id, entry: read.entry, callId: '' }, 'code'))
    assert(!validChatRequest({ action: 'result', id, entry: read.entry, callId: 'a', path: 'x' }, 'code'))
    // CAS adds no copy of a result: the text of the file is only in Pi's own tool results.
    const sessions = path.join(profile, 'pi-cas-v1', 'code', 'sessions')
    const lines = (await readFile(path.join(sessions, (await readdir(sessions)).find(name => name.endsWith('_' + id + '.jsonl'))!), 'utf8')).split('\n')
    assert(lines.filter(line => line.includes('"customType":"cas.')).every(line => !line.includes('contenido base')))

    service = open()
    assert.deepEqual(summary((await service.code.request({ action: 'read', id })).messages), expected)

    // Blocked by a rule is not an error of the tool.
    deltas.length = 0
    const planned = randomUUID()
    turns = [{ calls: [{ name: 'powershell', args: { command: 'Set-Content prohibido.txt x' } }] }]
    const blocked = await service.code.request(send(planned, 'Plan'))
    assert.deepEqual(summary(blocked.messages), ['powershell:blocked', 'text'])
    assert.deepEqual([...toolEvents().values()], ['blocked'])
    assert.deepEqual(summary((await open().code.request({ action: 'read', id: planned })).messages), ['powershell:blocked', 'text'])

    // Denied by the user: one block, the one there already was.
    deltas.length = 0; decide = false
    const manual = randomUUID()
    turns = [{ calls: [{ name: 'write', args: { path: 'nuevo.txt', content: 'x' } }] }]
    const denied = await service.code.request(send(manual, 'Manual'))
    decide = true
    assert.deepEqual(summary(denied.messages), ['write:denegada', 'text'])
    assert.deepEqual(liveBlocks().map(block => block.kind), ['denied'])
    assert.deepEqual([...toolEvents().values()], ['denied'])

    // Stopping: what had finished stays finished, what was running is what the journal says, the rest never ran.
    deltas.length = 0
    const stopping = randomUUID()
    turns = [{ calls: [{ name: 'read', args: { path: 'base.txt' } }, { name: 'powershell', args: { command: 'Start-Sleep -Seconds 30' } }, { name: 'read', args: { path: 'base.txt' } }] }]
    onDelta = delta => {
      if (delta.kind === 'tool' && delta.tool.name === 'powershell' && delta.tool.status === 'running') void delay(1_500).then(() => service.code.request({ action: 'stop', id: stopping }))
    }
    const stopped: ChatReply = await service.code.request(send(stopping, 'Automático'))
    onDelta = () => {}
    assert.equal(stopped.cancelled, true)
    const after = summary(stopped.messages)
    assert.equal(after[0], 'read:done')
    assert.match(after[1]!, /^(powershell:(cancelled|unknown|unconfirmed)|powershell:denegada:(unknown|unconfirmed))$/)
    assert.equal(after[2], 'read:not-run')
    assert.deepEqual(summary((await open().code.request({ action: 'read', id: stopping })).messages), after)

    // Chat with folders gets the same data.
    const chatId = randomUUID()
    turns = [{ calls: [{ name: 'read', args: { path: 'base.txt' } }] }]
    const chatted = await service.chat.request(send(chatId, 'Automático'))
    assert.deepEqual(summary(chatted.messages), ['read:done', 'text'])
    assert((await resultOf(chatId, toolBlocks(chatted.messages)[0]!, 'chat')).result!.text.startsWith('contenido base'))

    // A retry is another branch: the calls of the answer left behind are not offered.
    const old = toolBlocks(chatted.messages)[0]!
    turns = []
    const retried = await service.chat.request({ action: 'retry', id: chatId, model, effort: 'high', response: chatted.messages!.at(-1)!.id!, scope: { folderIds: [picked.folder.selection.folderId], mode: 'Automático' } })
    assert.equal(retried.error, undefined)
    assert((await resultOf(chatId, old, 'chat')).error)
    // Stopping while a read runs: that read is cancelled, the one before it stays done.
    const reading = () => new Promise<string>(resolve => { started = resolve })
    for (const [file, final] of [['lento.txt', 'cancelled'], ['terco.txt', 'done']] as const) {
      deltas.length = 0
      const cancelling = randomUUID()
      turns = [{ calls: [{ name: 'read', args: { path: 'base.txt' } }, { name: 'read', args: { path: file } }] }]
      const running = reading()
      const pendingRun = service.code.request(send(cancelling, 'Automático'))
      await running
      await service.code.request({ action: 'stop', id: cancelling })
      const cut = await pendingRun
      assert.equal(cut.cancelled, true)
      assert.deepEqual(summary(cut.messages), ['read:done', 'read:' + final], file)
      assert.deepEqual([...toolEvents().values()], ['done', final])
      assert.deepEqual(summary((await open().code.request({ action: 'read', id: cancelling })).messages), ['read:done', 'read:' + final])
    }

    // Asking for a result while the run goes on.
    deltas.length = 0
    const working = randomUUID()
    turns = [{ calls: [{ name: 'read', args: { path: 'base.txt' } }] }, { calls: [{ name: 'read', args: { path: 'lento.txt' } }] }]
    const liveCall = (name: string) => liveBlocks().find((block): block is ToolBlock => block.kind === 'tool' && block.tool.target === name)!
    let early: Promise<ChatReply> | undefined
    onDelta = delta => {
      // As soon as the call shows as done, one message later, as a click through IPC would arrive.
      if (!early && delta.kind === 'tool' && delta.tool.status === 'done') early = new Promise(resolve => setImmediate(() => resolve(resultOf(working, liveCall('base.txt')))))
    }
    let running = reading()
    const ongoing = service.code.request(send(working, 'Automático'))
    await running
    onDelta = () => {}
    assert((await early!).result?.text.startsWith('contenido base'), 'El resultado está disponible apenas la llamada figura completada')
    const before = { requests: modelRequests, reads: reads.length, events: deltas.length }
    const [done, inFlight] = [liveCall('base.txt'), liveCall('lento.txt')]
    for (let i = 0; i < 3; i++) assert((await resultOf(working, done)).result!.text.startsWith('contenido base'))
    assert((await resultOf(working, inFlight)).error, 'Una llamada en curso todavía no tiene resultado')
    assert((await resultOf(randomUUID(), done)).error)
    assert((await resultOf(chatId, done)).error)
    assert((await resultOf(working, old)).error)
    assert((await resultOf(working, done, 'chat')).error)
    await delay(100)
    assert.deepEqual({ requests: modelRequests, reads: reads.length, events: deltas.length }, before, 'Consultar no produce llamadas ni eventos')
    release()
    const finished = await ongoing
    assert.equal(finished.error, undefined); assert.equal(finished.cancelled, undefined)
    assert.deepEqual(summary(finished.messages), ['read:done', 'read:done', 'text'])
    assert((await resultOf(working, inFlight)).result!.text.includes('lento.txt'))

    // While a retry runs, the calls of the branch it replaces cannot be read.
    deltas.length = 0
    const branched = randomUUID()
    turns = [{ calls: [{ name: 'read', args: { path: 'base.txt' } }] }]
    const original = await service.chat.request(send(branched, 'Automático'))
    const replaced = toolBlocks(original.messages)[0]!
    turns = [{ calls: [{ name: 'read', args: { path: 'lento.txt' } }] }]
    running = reading()
    const again = service.chat.request({ action: 'retry', id: branched, model, effort: 'high', response: original.messages!.at(-1)!.id!, scope: { folderIds: [picked.folder.selection.folderId], mode: 'Automático' } })
    await running
    assert((await resultOf(branched, replaced, 'chat')).error)
    release()
    assert.equal((await again).error, undefined)

    // Just after sending, before the run has opened the session, what was already there is still offered.
    let letGo = () => {}
    holdModel = new Promise<void>(resolve => { letGo = resolve })
    const preparing = service.code.request(send(working, 'Automático', 'seguí'))
    await delay(50)
    assert((await resultOf(working, done)).result, 'El resultado anterior se puede abrir mientras se prepara la ejecución')
    letGo(); holdModel = undefined
    assert.equal((await preparing).error, undefined)
    // Long outputs: `truncated` says what Pi left out, for the partial and for the result.
    const printed = async (command: string) => {
      deltas.length = 0
      const session = randomUUID()
      turns = [{ calls: [{ name: 'powershell', args: { command } }] }]
      const done = await service.code.request(send(session, 'Automático'))
      assert.equal(done.error, undefined)
      const partial = deltas.flatMap(({ delta }) => delta.kind === 'tool-output' ? [delta] : [])
      return { partial, result: (await resultOf(session, toolBlocks(done.messages)[0]!)).result! }
    }
    // Thousands of short lines: under 8 000 characters, and still not all of it.
    const short_lines = await printed("foreach ($i in 1..3000) { 'x' }; Start-Sleep -Milliseconds 1500")
    assert(short_lines.partial.at(-1)!.text.length < 8_000)
    assert.equal(short_lines.partial.at(-1)!.truncated, true, 'Parcial con líneas omitidas')
    assert.equal(short_lines.result.truncated, true, 'Resultado con líneas omitidas')
    // Several megabytes: the partial keeps its limit and the end of the output.
    const large = await printed("$l = 'y' * 100; foreach ($i in 1..30000) { $l }; 'FINAL-DE-SALIDA'; Start-Sleep -Milliseconds 1500")
    assert(large.partial.every(item => item.text.length <= 8_000))
    assert(large.partial.at(-1)!.text.includes('FINAL-DE-SALIDA') && large.partial.at(-1)!.truncated)
    assert(large.result.truncated && large.result.text.includes('FINAL-DE-SALIDA'))
    // A credential written in two goes, then left on the edge of each cut: CAS's 8 000 characters and Pi's 50 KB.
    const write = (text: string) => `[Console]::Out.Write(${text}); [Console]::Out.Flush()`
    const split = await printed([write("('a' * 60000)"), write("'CLAVE-PARTIDA-'"), 'Start-Sleep -Milliseconds 900', write("'QWZX-987654'"),
      write("('b' * 7990)"), 'Start-Sleep -Milliseconds 900', write("('c' * 43200)"), 'Start-Sleep -Milliseconds 900'].join('; '))
    assert(split.partial.length >= 2 && split.result.truncated)
    for (const text of [...split.partial.map(item => item.text), split.result.text]) {
      for (const piece of ['CLAVE', 'PARTIDA', 'QWZX', '987654']) assert(!text.includes(piece), 'Fragmento de la credencial: ' + piece)
    }
    // Nothing left out, nothing said to be.
    const short = await printed("'poco'; Start-Sleep -Milliseconds 900")
    assert.equal(short.partial.at(-1)!.truncated, false); assert.equal(short.result.truncated, false)
    // E5.1.3 B: the facts the transcript words, live and after reopening.
    await writeFile(path.join(folder, 'cinco.txt'), 'a\nb\nc\nd\ne\n')
    await writeFile(path.join(folder, 'previo.txt'), 'antes')
    const facts = randomUUID()
    turns = [{ calls: [
      { name: 'write', args: { path: 'nuevo.txt', content: 'uno' } },
      { name: 'write', args: { path: 'previo.txt', content: 'después' } },
      { name: 'read', args: { path: 'cinco.txt', offset: 3, limit: 40 } },
      { name: 'read', args: { path: 'cinco.txt' } },
      { name: 'find', args: { pattern: '*.txt' } },
      { name: 'powershell', args: { command: "'hola'", description: 'Saluda' } },
    ] }]
    const factual = await service.code.request(send(facts, 'Automático'))
    assert.equal(factual.error, undefined)
    const wording = (messages: ChatMessage[]) => toolBlocks(messages).map(block => callSegments(block.tool).map(part => part.text).join(' '))
    const worded = ['Creado nuevo.txt +1', 'Editó previo.txt +1 −1', 'Leído cinco.txt (3–5)', 'Leído cinco.txt', 'Buscó archivos', 'Saluda']
    assert.deepEqual(wording(factual.messages!), worded)
    assert.equal(toolBlocks(factual.messages!)[4]!.tool.pattern, '*.txt')
    assert.deepEqual(wording((await open().code.request({ action: 'read', id: facts })).messages!), worded)

    // While a call waits for its authorization, it says which one it is: the card is the only thing that shows it.
    const asking = randomUUID()
    turns = [{ calls: [{ name: 'write', args: { path: 'pedido.txt', content: 'x' } }] }]
    let asked: ChatApproval | undefined
    onDelta = delta => { if (delta.kind === 'approval' && delta.approval) asked = delta.approval }
    const approved = await service.code.request(send(asking, 'Manual'))
    onDelta = () => {}
    const waited = toolBlocks(approved.messages!)[0]!
    assert.deepEqual([asked?.entry, asked?.callId], [waited.entry, waited.tool.id])
    assert.deepEqual(activityItems(approved.messages!, waited.entry + ':' + waited.tool.id).flat().filter(item => item.kind !== 'block'), [])

    // A restriction of CAS reads as blocked; an operation that failed while running stays an error. Both survive reopening.
    const refused = randomUUID()
    await writeFile(path.join(base, 'ajeno.txt'), 'ajeno')
    await mkdir(path.join(folder, 'subcarpeta'))
    turns = [{ calls: [{ name: 'read', args: { path: path.join(base, 'ajeno.txt') } }, { name: 'ls', args: { path: base } }, { name: 'read', args: { path: '../ajeno.txt' } },
      { name: 'read', args: { path: 'no-existe.txt' } }, { name: 'read', args: { path: 'subcarpeta' } }, { name: 'edit', args: { path: 'base.txt', edits: [{ oldText: 'no-está', newText: 'x' }] } }] }]
    const statuses = (messages: ChatMessage[]) => toolBlocks(messages).map(block => block.tool.status)
    const kept = ['blocked', 'blocked', 'blocked', 'error', 'error', 'error']
    assert.deepEqual(statuses((await service.code.request(send(refused, 'Automático'))).messages!), kept)
    assert.deepEqual(statuses((await open().code.request({ action: 'read', id: refused })).messages!), kept)

    // Each write and edit keeps what it did, in Pi's session: not what the file holds later.
    // The tools learn credentials as they would in use: here, from a sensitive variable of the environment.
    process.env.CAS_FIXTURE_TOKEN = SECRET
    const history = randomUUID()
    const cards: ChatApproval[] = []
    onDelta = delta => { if (delta.kind === 'approval' && delta.approval) cards.push(delta.approval) }
    turns = [{ calls: [{ name: 'write', args: { path: 'historia.txt', content: 'primera versión\nsin claves\n' } }] },
      { calls: [{ name: 'edit', args: { path: 'historia.txt', edits: [{ oldText: 'primera versión', newText: 'segunda versión\notra línea' }] } }] },
      { calls: [{ name: 'write', args: { path: 'historia.txt', content: 'tercera versión\n' } }] }]
    const wrote = await service.code.request(send(history, 'Manual'))
    onDelta = () => {}
    // A credential is known, and these operations do not hold it: they show and copy as always.
    assert.deepEqual(cards.map(approval => approval.copy), ['primera versión\nsin claves\n', 'segunda versión\notra línea', 'tercera versión\n'])
    assert.equal(await readFile(path.join(folder, 'historia.txt'), 'utf8'), 'tercera versión\n', 'La sobrescritura escribe exactamente lo pedido')
    await writeFile(path.join(folder, 'historia.txt'), 'cambiado por fuera\n')
    const seen = async (messages: ChatMessage[]) => Promise.all(toolBlocks(messages).map(async block => {
      const { preview } = (await service.code.request({ action: 'result', id: history, entry: block.entry, callId: block.tool.id })).result!
      return { counts: [block.tool.added, block.tool.removed], preview: preview! }
    }))
    const first = await seen(wrote.messages!)
    assert.deepEqual(first.map(item => item.counts), [[2, undefined], [2, 1], [1, 3]])
    assert.deepEqual(first.map(item => item.preview.copy), [cards[0]!.copy, 'segunda versión\notra línea', 'tercera versión\n'])
    assert.deepEqual(first[0]!.preview.rows.map(row => row.type + ' ' + row.line), ['add 1', 'add 2'])
    assert(first[2]!.preview.rows.some(row => row.type === 'del' && row.text === 'segunda versión'), 'La sobrescritura compara con lo que había en ese momento')
    assert(first.every(item => path.isAbsolute(item.preview.path) && !item.preview.omitted))
    service = open()
    assert.deepEqual(await seen((await service.code.request({ action: 'read', id: history })).messages!), first, 'Igual al reabrir')
    delete process.env.CAS_FIXTURE_TOKEN

    // A credential of several lines: no preview, no copy and no diff kept, wherever a change would show part of it.
    const keyLines = ['-----BEGIN FICTICIA-----', 'lineaUNOficticia0001', 'k1x', 'q9', '-----END FICTICIA-----']
    const fragments = ['FICTICIA', 'lineaUNO', 'k1x', 'q9']
    const clean = (value: unknown, label: string) => { for (const piece of fragments) assert(!JSON.stringify(value ?? null).includes(piece), label + ': ' + piece) }
    const sessionResults = async (marker: string) => {
      const files = (await readdir(profile, { recursive: true })).filter(name => String(name).endsWith('.jsonl'))
      const text = (await Promise.all(files.map(name => readFile(path.join(profile, String(name)), 'utf8')))).find(value => value.includes(marker))!
      return text.split('\n').filter(line => line.includes('"role":"toolResult"'))
    }
    // CRLF in the credential, LF in what the model writes.
    process.env.CAS_FIXTURE_PRIVATE_KEY = keyLines.join('\r\n')
    const keyed = randomUUID(), keyCards: ChatApproval[] = []
    onDelta = delta => { if (delta.kind === 'approval' && delta.approval) keyCards.push(delta.approval) }
    const file = 'material.txt'
    turns = [{ calls: [{ name: 'write', args: { path: file, content: ['marca-material', ...keyLines, 'fin'].join('\n') + '\n' } }] },
      // Part of the credential changes, then only its neighbour, then the whole file is overwritten.
      { calls: [{ name: 'edit', args: { path: file, edits: [{ oldText: 'k1x', newText: 'k1y' }] } }] },
      { calls: [{ name: 'edit', args: { path: file, edits: [{ oldText: 'fin', newText: 'final' }] } }] },
      { calls: [{ name: 'write', args: { path: file, content: 'sin nada\n' } }] }]
    const wrote_key = await service.code.request(send(keyed, 'Manual'))
    onDelta = () => {}
    assert.equal(await readFile(path.join(folder, file), 'utf8'), 'sin nada\n', 'En disco se escribe lo pedido')
    assert.deepEqual(keyCards.map(card => [card.preview?.omitted, card.preview?.rows.length, card.copy]), Array(4).fill([true, 0, undefined]))
    clean(keyCards.map(card => card.preview), 'Vista pendiente')
    const hidden = async (messages: ChatMessage[]) => Promise.all(toolBlocks(messages).map(async block => {
      const { result } = await service.code.request({ action: 'result', id: keyed, entry: block.entry, callId: block.tool.id })
      clean(result, 'Resultado')
      assert.deepEqual([result!.preview?.omitted, result!.preview?.rows.length, result!.preview?.copy], [true, 0, undefined])
      return [block.tool.added, block.tool.removed]
    }))
    const counted = await hidden(wrote_key.messages!)
    assert.deepEqual(counted, [[7, undefined], [1, 1], [1, 1], [1, 7]], 'Los contadores son los reales')
    const storedResults = await sessionResults('marca-material')
    clean(storedResults, 'Sesión de Pi')
    assert(storedResults.every(line => !line.includes('"diff"') && !line.includes('"patch"')))
    service = open()
    assert.deepEqual(await hidden((await service.code.request({ action: 'read', id: keyed })).messages!), counted, 'Igual al reabrir')

    // What an earlier version stored: recognized when read, and the session file is left as it was.
    delete process.env.CAS_FIXTURE_PRIVATE_KEY
    const older = randomUUID()
    await writeFile(path.join(folder, 'antiguo.txt'), ['marca-antigua', ...keyLines, 'fin'].join('\n') + '\n')
    turns = [{ calls: [{ name: 'edit', args: { path: 'antiguo.txt', edits: [{ oldText: 'k1x', newText: 'k1y' }] } }] }]
    const earlier = await service.code.request(send(older, 'Automático'))
    const edited = toolBlocks(earlier.messages!)[0]!
    const resultNow = () => service.code.request({ action: 'result', id: older, entry: edited.entry, callId: edited.tool.id })
    assert((await resultNow()).result!.preview!.rows.length > 0, 'Sin credencial conocida, el diff de Pi se muestra igual que siempre')
    const untouched = await sessionResults('k1y')
    process.env.CAS_FIXTURE_PRIVATE_KEY = keyLines.join('\n')
    const later = (await resultNow()).result!
    assert.deepEqual(later.preview, { path: path.join(folder, 'antiguo.txt'), rows: [], omitted: true })
    clean(later, 'Historial anterior')
    assert.deepEqual(await sessionResults('k1y'), untouched)
    delete process.env.CAS_FIXTURE_PRIVATE_KEY

    // A credential found while the operation ran stays hidden after it is rotated or removed, and after reopening.
    const credentials = { una: ['credencial-ficticia-ALFA-123456'], varias: ['-----BEGIN FICTICIA-----', 'lineaBETAficticia0001', 'j7m', '-----END FICTICIA-----'] }
    for (const [kind, lines] of Object.entries(credentials)) {
      const pieces = kind === 'una' ? ['ALFA-123456'] : ['lineaBETA', 'j7m']
      const hiddenFrom = (value: unknown) => { for (const piece of pieces) assert(!JSON.stringify(value ?? null).includes(piece), kind + ': ' + piece) }
      process.env.CAS_FIXTURE_PRIVATE_KEY = lines.join('\n')
      const session = randomUUID(), name = 'rotada-' + kind + '.txt', body = ['marca-' + kind, ...lines, 'fin'].join('\n') + '\n'
      // Creation, an edit beside the credential, an overwrite that removes it, and one more that has nothing to do with it.
      turns = [{ calls: [{ name: 'write', args: { path: name, content: body } }] },
        { calls: [{ name: 'edit', args: { path: name, edits: [{ oldText: 'fin', newText: 'final' }] } }] },
        { calls: [{ name: 'write', args: { path: name, content: 'limpio ' + kind + '\n' } }] },
        { calls: [{ name: 'edit', args: { path: name, edits: [{ oldText: 'limpio', newText: 'corriente' }] } }] }]
      const ran = await service.code.request(send(session, 'Automático'))
      assert.equal(await readFile(path.join(folder, name), 'utf8'), 'corriente ' + kind + '\n')
      const check = async (messages: ChatMessage[], when: string) => {
        const views = await Promise.all(toolBlocks(messages).map(async block => {
          const { result } = await service.code.request({ action: 'result', id: session, entry: block.entry, callId: block.tool.id })
          hiddenFrom(result)
          return { counts: [block.tool.added, block.tool.removed], omitted: !!result!.preview!.omitted, rows: result!.preview!.rows.length > 0, copy: result!.preview!.copy }
        }))
        const omitted = (counts: Array<number | undefined>) => ({ counts, omitted: true, rows: false, copy: undefined })
        const size = lines.length + 2
        assert.deepEqual(views, [omitted([size, undefined]), omitted([1, 1]), omitted([1, size]),
          { counts: [1, 1], omitted: false, rows: true, copy: 'corriente' }], kind + ' ' + when)
      }
      await check(ran.messages!, 'al ejecutar')
      const stored = async () => {
        const files = (await readdir(profile, { recursive: true })).filter(file => String(file).endsWith('.jsonl'))
        const text = (await Promise.all(files.map(file => readFile(path.join(profile, String(file)), 'utf8')))).find(value => value.includes('marca-' + kind))!
        return text.split('\n').filter(line => line.includes('"role":"toolResult"'))
      }
      const results = await stored()
      hiddenFrom(results)
      assert.equal(results.filter(line => line.includes('"omitted":true')).length, 3)
      for (const when of ['rotada', 'eliminada']) {
        if (when === 'rotada') process.env.CAS_FIXTURE_PRIVATE_KEY = 'otra-credencial-ficticia-nueva'
        else delete process.env.CAS_FIXTURE_PRIVATE_KEY
        service = open()
        await check((await service.code.request({ action: 'read', id: session })).messages!, when)
      }
      assert.deepEqual(await stored(), results, 'La sesión no se reescribe')
    }

    // A file whose lines end with a lone CR: its whole content is one line of the diff.
    const crLines = ['lineaGAMMAficticia0001', 'lineaDELTAficticia0002']
    const crClean = (value: unknown, label: string) => { for (const piece of ['GAMMA', 'DELTA']) assert(!JSON.stringify(value ?? null).includes(piece), label + ': ' + piece) }
    process.env.CAS_FIXTURE_PRIVATE_KEY = crLines.join('\n')
    const crSession = randomUUID(), crFile = path.join(folder, 'solo-cr.txt'), crNew = 'limpio\rsin claves\r'
    await writeFile(crFile, ['marca', ...crLines, 'fin'].join('\r') + '\r')
    const crCards: ChatApproval[] = []
    onDelta = delta => { if (delta.kind === 'approval' && delta.approval) crCards.push(delta.approval) }
    turns = [{ calls: [{ name: 'write', args: { path: 'solo-cr.txt', content: crNew } }] }]
    const crRan = await service.code.request(send(crSession, 'Manual'))
    onDelta = () => {}
    assert.equal(await readFile(crFile, 'utf8'), crNew, 'En disco queda exactamente lo pedido')
    assert.deepEqual(crCards.map(card => [card.preview?.omitted, card.preview?.rows.length, card.copy]), [[true, 0, undefined]])
    crClean(crCards, 'Vista pendiente')
    const crView = async (messages: ChatMessage[]) => {
      const block = toolBlocks(messages)[0]!
      const { result } = await service.code.request({ action: 'result', id: crSession, entry: block.entry, callId: block.tool.id })
      crClean(result, 'Historial')
      assert.deepEqual([result!.preview?.omitted, result!.preview?.rows.length, result!.preview?.copy], [true, 0, undefined])
    }
    await crView(crRan.messages!)
    const crFiles = (await readdir(profile, { recursive: true })).filter(name => String(name).endsWith('.jsonl'))
    const crStored = (await Promise.all(crFiles.map(name => readFile(path.join(profile, String(name)), 'utf8')))).find(text => text.includes('solo-cr.txt'))!
    const crResults = crStored.split('\n').filter(line => line.includes('"role":"toolResult"'))
    assert(crResults.length === 1 && crResults[0]!.includes('"omitted":true') && !crResults[0]!.includes('"diff"'))
    crClean(crResults, 'Sesión de Pi')
    delete process.env.CAS_FIXTURE_PRIVATE_KEY
    service = open()
    await crView((await service.code.request({ action: 'read', id: crSession })).messages!)

    console.log('E5.1.3 B: datos reales y autorización identificada OK')
    // Stopping a command that had printed: its output stays, redacted, as Pi's own result, and the call stays unknown.
    deltas.length = 0
    const halted = randomUUID()
    turns = [{ calls: [{ name: 'powershell', args: { command: "'antes-de-detener'; [Console]::Out.Write('CLAVE-PARTIDA-'); [Console]::Out.Flush(); Start-Sleep -Seconds 30" } }] }]
    let asked_stop = false
    onDelta = delta => { if (!asked_stop && delta.kind === 'tool-output' && delta.text.includes('antes-de-detener')) { asked_stop = true; setImmediate(() => void service.code.request({ action: 'stop', id: halted })) } }
    const halted_reply = await service.code.request(send(halted, 'Automático'))
    onDelta = () => {}
    assert.equal(asked_stop, true)
    const interruptedBlock = (messages: ChatMessage[]) => messages.flatMap(message => message.blocks ?? []).find(block => block.kind === 'denied')
    const cutBlock = interruptedBlock(halted_reply.messages!) as Extract<AssistantBlock, { kind: 'denied' }>
    assert.equal(cutBlock.interrupted, 'unknown', 'Sigue como resultado desconocido')
    const left = (await service.code.request({ action: 'result', id: halted, entry: cutBlock.entry!, callId: cutBlock.callId! })).result!
    assert(left.isError && left.text.includes('antes-de-detener') && left.text.endsWith('Command aborted'), left.text)
    assert(!left.text.includes('CLAVE'), 'Ni siquiera el comienzo de una credencial cortada')
    const reopened = open()
    const reread = interruptedBlock((await reopened.code.request({ action: 'read', id: halted })).messages!) as typeof cutBlock
    assert.equal(reread.interrupted, 'unknown')
    assert.equal((await reopened.code.request({ action: 'result', id: halted, entry: reread.entry!, callId: reread.callId! })).result!.text, left.text)
    console.log('E5.1.3 A: orden, un bloque por llamada, estados reales, parciales, resultados bajo demanda y reapertura OK')
  } finally {
    await catalog.close()
    db.close()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
}

void main().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1) })
