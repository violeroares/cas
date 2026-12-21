// E5.1.8A: context occupancy from Pi for any endpoint, the retry without stream_options, and the figures the panel shows.
// Local fixtures only: no inference, no credentials, and no proof of how a real server behaves.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { createAgentSession, SessionManager, SettingsManager, type ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createCatalog } from '../electron/catalog'
import { encryptedCredentials } from '../electron/credentials'
import { chatService } from '../electron/chat'
import { contextProgress } from '../electron/context-progress'
import { contextSnapshot, readContext, saveContext } from '../electron/context-record'
import { openDatabase } from '../electron/database'
import { forgetStreamUsage, streamUsageFetch } from '../electron/endpoint-usage'
import { sqliteGrantStore } from '../electron/execution-grants'
import { executionProtection } from '../electron/execution-protection'
import { localExecutionService } from '../electron/local-execution'
import { localFolders } from '../electron/local-folders'
import { repositories } from '../electron/repositories'
import { workspaces } from '../electron/workspaces'
import { contextCapacity, contextFigures, percentText, type ContextSnapshot } from '../src/context-usage'
import type { ChatDelta, ChatRequest } from '../src/chat-contract'
import type { CatalogReply } from '../src/catalog-contract'

function figures() {
  const snapshot: ContextSnapshot = { model: 'm', tokens: 10_049, estimated: false, parts: { messages: 333, system: 333, tools: 333 } }
  const known = contextFigures(snapshot, 'm', { tokens: 128_000, theoretical: false })
  assert.equal(known.used, 10_000)
  assert.equal(known.categories!.messages.tokens + known.categories!.system.tokens + known.categories!.tools.tokens, known.used)
  assert.equal(known.free, 128_000 - 10_000)
  const tenths = (value: number) => Math.round(value * 10)
  assert.equal(tenths(known.categories!.messages.percent!) + tenths(known.categories!.system.percent!) + tenths(known.categories!.tools.percent!), tenths(known.percent!))
  assert.equal(known.approximate, false)
  assert.equal(contextFigures({ ...snapshot, estimated: true }, 'm', { tokens: 128_000, theoretical: false }).approximate, true)
  // A theoretical maximum makes percentage and free space estimates, never the reported occupancy.
  const maximum = contextFigures(snapshot, 'm', { tokens: 128_000, theoretical: true })
  assert.equal(maximum.approximate, true); assert.equal(maximum.usedApproximate, false)
  // Unknown capacity: occupancy only.
  const unknown = contextFigures(snapshot, 'm', { theoretical: false })
  assert.equal(unknown.used, 10_000); assert.equal(unknown.percent, undefined); assert.equal(unknown.free, undefined)
  assert.equal(unknown.categories!.messages.percent, undefined)
  // Above capacity: shown as it is, with no negative free space, and the bar never overflows.
  const over = contextFigures(snapshot, 'm', { tokens: 8_000, theoretical: false })
  assert.equal(over.percent, 125); assert.equal(over.free, 0)
  assert(Object.values(over.categories!).reduce((sum, item) => sum + item.width, 0) <= 100.001)
  // Something occupied is never shown as zero.
  const tiny = contextFigures({ model: 'm', tokens: 1_700, estimated: true, parts: { messages: 200, system: 300, tools: 1_200 } }, 'm', { tokens: 1_048_576, theoretical: true })
  assert.equal(percentText(tiny.percent!, tiny.exactPercent!), '0.2%')
  assert.equal(percentText(tiny.categories!.messages.percent!, tiny.categories!.messages.exactPercent!), '<0.1%')
  const minimal = contextFigures({ model: 'm', tokens: 30, estimated: true, parts: { messages: 30, system: 0, tools: 0 } }, 'm', { tokens: 1_048_576, theoretical: false })
  assert.equal(minimal.percent, 0); assert.equal(percentText(minimal.percent!, minimal.exactPercent!), '<0.1%')
  assert.equal(percentText(0, 0), '0.0%'); assert.equal(percentText(0, 0.07), '0.1%'); assert.equal(percentText(12.34, 12.34), '12.3%')
  // Another model selected, or nothing measured: nothing is reused, the capacity stays.
  for (const stale of [contextFigures(snapshot, 'other', { tokens: 8_000, theoretical: false }), contextFigures(undefined, 'm', { tokens: 8_000, theoretical: false }),
    contextFigures({ model: 'm', estimated: true }, 'm', { tokens: 8_000, theoretical: false })]) {
    assert.equal(stale.used, undefined); assert.equal(stale.percent, undefined); assert.equal(stale.categories, undefined); assert.equal(stale.capacity, 8_000)
  }
  assert.deepEqual(contextCapacity({ provider: 'cas-1', context: 32_000 }), { tokens: 32_000, theoretical: true })
  assert.deepEqual(contextCapacity({ provider: 'cas-1', context: 32_000, effectiveContext: 4_096 }), { tokens: 4_096, theoretical: false, observed: true })
  assert.deepEqual(contextCapacity({ provider: 'cas-1', context: 32_000, effectiveContext: 8_192, effectiveContextSource: 'served' }), { tokens: 8_192, theoretical: false, served: true })
  assert.deepEqual(contextCapacity({ provider: 'anthropic', context: 200_000 }), { tokens: 200_000, theoretical: false })
  // A router declares a maximum, not the window of whatever ends up answering; a variant of a model is not a router.
  for (const modelId of ['auto', 'openrouter/auto', 'openrouter/free', 'vendor/nuevo-router']) {
    assert.equal(contextCapacity({ provider: 'openrouter', modelId, context: 2_000_000 }).theoretical, true, modelId)
  }
  assert.equal(contextCapacity({ provider: 'openrouter', modelId: 'vendor/modelo:free', context: 2_000_000 }).theoretical, false)
  assert.equal(contextCapacity({ provider: 'otro', modelId: 'auto', context: 2_000_000 }).theoretical, false)
  assert.deepEqual(contextCapacity({ provider: 'cas-1' }), { tokens: undefined, theoretical: false })
  assert.deepEqual(contextCapacity(undefined), { tokens: undefined, theoretical: false })
}

async function retries() {
  const usage = { model: 'm', stream: true, stream_options: { include_usage: true }, messages: [{ role: 'user', content: 'stream_options' }] }
  const run = async (key: [string, string, string, string], reply: (body: any) => { status: number; body: string }, options: { abort?: boolean; body?: object } = {}) => {
    const sent: any[] = []
    const controller = new AbortController()
    const send = (async (_: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body)); sent.push(body)
      if (options.abort) controller.abort()
      const answer = reply(body)
      return new Response(answer.body, { status: answer.status })
    }) as typeof fetch
    const response = await streamUsageFetch(key, send)('http://fixture', { method: 'POST', body: JSON.stringify(options.body ?? usage), signal: controller.signal })
    return { sent, response }
  }
  const refusing = (error: object, status = 400) => (body: any) => body.stream_options ? { status, body: JSON.stringify(error) } : { status: 200, body: 'ok' }
  const openai = { error: { message: 'Unrecognized request argument supplied: stream_options' } }
  const pydantic = { detail: [{ type: 'extra_forbidden', loc: ['body', 'stream_options'], msg: 'Extra inputs are not permitted', input: { include_usage: true } }] }
  for (const [name, error, status] of [['a', openai, 400], ['b', pydantic, 422], ['c', { message: 'include_usage is not supported' }, 400]] as const) {
    const key: [string, string, string, string] = [name, 'u', 'compatible', 'm']
    const first = await run(key, refusing(error, status))
    assert.deepEqual(first.sent.map(body => !!body.stream_options), [true, false], name + ': un solo reintento')
    assert.equal(first.response.status, 200)
    assert.deepEqual((await run(key, refusing(error, status))).sent.map(body => !!body.stream_options), [false], name + ': recordado')
    // Another model, address or endpoint is another configuration.
    for (const other of [[name, 'u', 'compatible', 'n'], [name, 'v', 'compatible', 'm'], [name + 'x', 'u', 'compatible', 'm']] as const) {
      assert.equal((await run([...other], () => ({ status: 200, body: 'ok' }))).sent[0].stream_options.include_usage, true)
    }
    forgetStreamUsage(name)
    assert.equal((await run(key, () => ({ status: 200, body: 'ok' }))).sent[0].stream_options.include_usage, true, name + ': invalidado')
  }
  const unrelated = [
    { error: { message: 'maximum context length exceeded' } },
    { detail: [{ loc: ['body', 'messages'], msg: 'Field required', input: usage }] },
    { error: { message: "1 validation error: model is not supported. Request: {'stream_options': {'include_usage': True}, 'messages': []}" } },
  ]
  for (const [index, error] of unrelated.entries()) {
    const result = await run(['o' + index, 'u', 'compatible', 'm'], refusing(error))
    assert.equal(result.sent.length, 1, 'Error ajeno ' + index); assert.equal(result.response.status, 400)
    assert.equal(await result.response.text(), JSON.stringify(error), 'El error llega intacto')
  }
  assert.equal((await run(['s', 'u', 'compatible', 'm'], refusing(openai, 500))).sent.length, 1)
  assert.equal((await run(['t', 'u', 'compatible', 'm'], refusing(openai), { abort: true })).sent.length, 1, 'Cancelado')
  // A refusal that stays without the option is not remembered.
  const both = await run(['f', 'u', 'compatible', 'm'], () => ({ status: 400, body: JSON.stringify(openai) }))
  assert.equal(both.sent.length, 2); assert.equal(both.response.status, 400)
  assert.equal((await run(['f', 'u', 'compatible', 'm'], () => ({ status: 200, body: 'ok' }))).sent[0].stream_options.include_usage, true)
  // Requests at the same time: each retries once, and then it is remembered.
  const together = await Promise.all([1, 2, 3].map(() => run(['p', 'u', 'compatible', 'm'], refusing(openai))))
  assert(together.every(result => result.sent.length === 2 && result.response.status === 200))
}

/** The rules of the live figure, with a fake clock. */
async function progressRules() {
  let clock = 0, total = 1_000, open = true
  const sent: ContextSnapshot[] = []
  const progress = contextProgress(() => ({ model: 'm', tokens: total, estimated: false, parts: { messages: total, system: 0, tools: 0 } }), value => { sent.push(value) }, () => open, () => clock)
  const partial = (chars: number) => ({ role: 'assistant' as const, content: [{ type: 'text' as const, text: 'x'.repeat(chars) }] }) as never
  progress.settle(); progress.settle()
  assert.equal(sent.length, 1, 'Sin cambio visible no hay evento')
  clock = 500; progress.partial(partial(4_000)); assert.equal(sent.length, 1, 'Como máximo una vez por segundo')
  clock = 1_000; progress.partial(partial(4_000))
  assert.deepEqual({ tokens: sent[1]!.tokens, estimated: sent[1]!.estimated, messages: sent[1]!.parts!.messages }, { tokens: 2_000, estimated: true, messages: 2_000 })
  clock = 2_000; progress.partial(partial(4_100)); assert.equal(sent.length, 2, 'La misma cifra visible no se repite')
  // Once the answer ends, the partial is never added on top of the saved message.
  total = 2_000; progress.appended(); clock = 3_000; progress.partial(partial(4_000))
  assert.equal(sent.length, 2)
  await Promise.resolve()
  assert.deepEqual({ tokens: sent[2]!.tokens, estimated: sent[2]!.estimated }, { tokens: 2_000, estimated: false })
  total = 5_000; progress.appended(); progress.close()
  await Promise.resolve()
  clock = 9_000; progress.partial(partial(4_000)); progress.settle()
  assert.equal(sent.length, 3, 'Cerrado no publica nada')
  open = false
  const stopped = contextProgress(() => ({ model: 'm', tokens: 1, estimated: true }), value => { sent.push(value) }, () => open, () => clock)
  stopped.settle(); assert.equal(sent.length, 3, 'Cancelado no publica')
}

type Mode = 'usage' | 'omit' | 'reject' | 'slow'

async function until(check: () => unknown, what: string) {
  for (let i = 0; i < 250; i++) { if (await check()) return; await delay(20) }
  assert.fail(what)
}

/** E5.1.8A. The capacity a model is really running with: per endpoint and model, only while CAS is open. */
async function capacities(base: string) {
  const profile = path.join(base, 'capacidad')
  await mkdir(profile)
  app.setPath('userData', profile)
  const server = { loaded: {} as Record<string, number>, loadOnChat: {} as Record<string, number>, psCalls: 0, psStatus: 200, listStatus: 200, held: [] as (() => void)[], hold: 0 }
  const trained: Record<string, number> = { grande: 1_048_576, chico: 262_144 }
  const http = createServer(async (request, response) => {
    const json = (value: unknown, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)) }
    let input = ''
    for await (const chunk of request) input += chunk
    const url = request.url!.replace(/^\/(otro|compatible|studio)/, '')
    if (request.url === '/compatible/v1/models') return json({ data: [{ id: 'vllm', max_model_len: 32_768 }, { id: 'llama', meta: { n_ctx: 8_192 } }, { id: 'nada' }] })
    if (request.url === '/studio/v1/models') return json({ data: [{ id: 'estudio' }] })
    if (url === '/api/v1/models') return json({ models: [{ type: 'llm', key: 'estudio', max_context_length: 131_072,
      loaded_instances: server.loaded.estudio ? [{ id: 'estudio', config: { context_length: server.loaded.estudio } }] : [] }] })
    if (url === '/v1/models') return json({ data: Object.keys(trained).map(id => ({ id })) }, server.listStatus)
    if (url === '/api/experimental/model-recommendations') return json({}, 404)
    if (url === '/api/show') return json({ capabilities: ['completion'], model_info: { 'general.architecture': 'x', 'x.context_length': trained[JSON.parse(input).model] } })
    if (url === '/api/ps') {
      server.psCalls++
      const answer = () => json({ models: Object.entries(server.loaded).map(([name, context_length]) => ({ name, context_length })) }, server.psStatus)
      if (server.hold > 0) {
        server.hold--
        const now = Object.entries(server.loaded).map(([name, context_length]) => ({ name, context_length }))
        return void server.held.push(() => json({ models: now }))
      }
      return answer()
    }
    Object.assign(server.loaded, server.loadOnChat)
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'grande', choices: [{ index: 0, delta: { content: 'listo' }, finish_reason: 'stop' }] }) + '\n\n')
    response.end('data: [DONE]\n\n')
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const address = http.address()
  assert(address && typeof address !== 'string')
  const root = 'http://127.0.0.1:' + address.port
  const db = openDatabase(profile)
  const repo = repositories(db)
  const updates: CatalogReply[] = []
  let catalog = await createCatalog(reply => { updates.push(reply) }, repo)
  try {
    const add = async (name: string, url: string, kind: 'ollama' | 'lm-studio' | 'compatible' = 'ollama', id?: string) =>
      (await catalog.request({ action: 'endpoint', name, url, kind, ...(id ? { id } : {}) })).catalog!
    let view = await add('uno', root + '/v1')
    const provider = view.providers.find(item => item.custom)!.id
    const of = (modelId: string, owner = provider) => view.models.find(item => item.provider === owner && item.modelId === modelId)!
    const grande = of('grande').id, chico = of('chico').id
    repo.setModel(grande, true); repo.setModel(chico, true)
    assert.equal(of('grande').effectiveContext, undefined, 'Sin cargar no hay capacidad efectiva')
    const latest = () => updates.at(-1)?.catalog?.models.find(item => item.id === grande)?.effectiveContext
    const window = async (model: string) => (await catalog.chatModel(model, '', new AbortController().signal)).model!.contextWindow
    assert.equal(await window(grande), 1_048_576)

    // Read once per run, after the first response, without holding it.
    const chat = chatService(profile, repo, catalog.chatModel, () => {})
    const talk = async (model = grande) => assert.equal((await chat.request({ action: 'send', id: randomUUID(), model, effort: '', text: 'hola' })).error, undefined)
    server.loadOnChat = { grande: 131_072 }
    let asked = server.psCalls
    await talk()
    await until(() => latest() === 131_072, 'La capacidad cargada llega sola a la interfaz')
    assert.equal(server.psCalls - asked, 1, 'Una consulta por ejecución')
    assert.equal(await window(grande), 131_072, 'Pi recibe la efectiva en la ejecución siguiente')

    // Each model has its own, and a model already given to Pi is not changed by another.
    const first = (await catalog.chatModel(grande, '', new AbortController().signal)).model!
    assert.equal(await window(chico), 262_144)
    assert.equal(first.contextWindow, 131_072)

    server.loadOnChat = { grande: 262_144 }
    await talk()
    await until(() => latest() === 262_144, 'Detecta el cambio de 128k a 256k')

    // Unloaded, or a query that fails: the last observation stays.
    server.loaded = {}; server.loadOnChat = {}
    view = (await catalog.request({ action: 'refresh' })).catalog!
    assert.equal(of('grande').effectiveContext, 262_144)
    server.psStatus = 500
    view = (await catalog.request({ action: 'refresh' })).catalog!
    assert.equal(of('grande').effectiveContext, 262_144)
    server.psStatus = 200; server.listStatus = 500
    view = (await catalog.request({ action: 'refresh' })).catalog!
    assert.equal(of('grande').effectiveContext, 262_144)
    server.listStatus = 200

    // A late answer never replaces a newer one, and nothing waits for it.
    server.loaded = { grande: 100_000 }; server.hold = 1
    await talk()
    await until(() => server.held.length === 1, 'La primera consulta queda pendiente')
    server.loaded = { grande: 200_000 }
    await talk()
    await until(() => latest() === 200_000, 'Llega la nueva')
    server.held.shift()!()
    await delay(150)
    view = (await catalog.request({ action: 'snapshot' })).catalog!
    assert.equal(of('grande').effectiveContext, 200_000)

    // Another endpoint with the same model ids never borrows it.
    server.loaded = {}
    view = await add('dos', root + '/otro/v1')
    const second = view.providers.find(item => item.custom && item.id !== provider)!.id
    assert.equal(of('grande', second).effectiveContext, undefined)
    // Renaming keeps it; another address does not, even with an answer of the old one still on its way.
    view = await add('renombrado', root + '/v1', 'ollama', provider)
    assert.equal(of('grande').effectiveContext, 200_000)
    server.loaded = { grande: 90_000 }; server.hold = 1
    await talk()
    await until(() => server.held.length === 1, 'Consulta de la dirección anterior')
    server.loaded = {}
    view = await add('renombrado', root + '/otro/v1', 'ollama', provider)
    server.held.shift()!()
    await delay(150)
    view = (await catalog.request({ action: 'snapshot' })).catalog!
    assert.equal(of('grande').effectiveContext, undefined, 'Cambiar la dirección invalida lo observado')

    // Compatible servers that say it, and LM Studio.
    view = await add('compatible', root + '/compatible/v1', 'compatible')
    const compatible = view.providers.find(item => item.custom === root + '/compatible/v1')!.id
    assert.deepEqual(['vllm', 'llama', 'nada'].map(id => of(id, compatible).effectiveContext), [32_768, 8_192, undefined])
    server.loaded = { estudio: 16_000 }
    view = await add('estudio', root + '/studio/v1', 'lm-studio')
    const studio = view.providers.find(item => item.custom === root + '/studio/v1')!.id
    assert.equal(of('estudio', studio).effectiveContext, 16_000)
    server.loaded = {}
    view = (await catalog.request({ action: 'refresh' })).catalog!
    assert.equal(of('estudio', studio).effectiveContext, 16_000)

    // Nothing observed is kept for the next start.
    assert(repo.catalog().models.every(item => item.effectiveContext === undefined))
    await catalog.close()
    catalog = await createCatalog(() => {}, repo)
    view = (await catalog.request({ action: 'snapshot' })).catalog!
    assert.equal(of('estudio', studio).effectiveContext, undefined)
  } finally {
    await catalog.close()
    db.close()
    http.closeAllConnections()
    await new Promise<void>(resolve => http.close(() => resolve()))
  }
}

/** Two models of one provider of Pi: each keeps the capacity Pi's catalog gives it, for the panel and for Pi. */
async function providerModels(base: string) {
  const profile = path.join(base, 'proveedor')
  await mkdir(profile)
  app.setPath('userData', profile)
  const native = globalThis.fetch
  let listed: { id: string; context_length: number }[] = []
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname === '127.0.0.1') return native(input, init)
    if (url.hostname === 'openrouter.ai' && url.pathname.endsWith('/models/user')) return Response.json({ data: listed })
    return new Response('', { status: url.hostname === 'openrouter.ai' ? 200 : 404 })
  }
  const credentials = encryptedCredentials(path.join(profile, 'claves.bin'))
  const db = openDatabase(profile)
  const repo = repositories(db)
  const catalog = await createCatalog(() => {}, repo, credentials)
  try {
    let view = (await catalog.request({ action: 'snapshot' })).catalog!
    // Any two chat models of the provider: what matters is that their capacities differ.
    const known = view.models.filter(item => item.provider === 'openrouter' && item.context)
    const one = known[0]!, two = known.find(item => item.context !== one.context)!
    listed = [{ id: one.modelId, context_length: 1_000_000 }, { id: two.modelId, context_length: 216_000 }]
    await credentials.modify('openrouter', async () => ({ type: 'api_key', key: 'clave-ficticia' }))
    view = (await catalog.request({ action: 'refresh' })).catalog!
    const snapshot: ContextSnapshot = { model: one.id, tokens: 50_000, estimated: false }
    for (const [item, capacity] of [[one, 1_000_000], [two, 216_000], [one, 1_000_000]] as const) {
      const entry = view.models.find(model => model.id === item.id)!
      assert.deepEqual(contextCapacity(entry), { tokens: capacity, theoretical: false })
      repo.setModel(item.id, true)
      const resolved = await catalog.chatModel(item.id, '', new AbortController().signal)
      assert.equal(resolved.model!.contextWindow, capacity, 'Pi recibe la capacidad del modelo elegido')
      const figures = contextFigures(snapshot, item.id, contextCapacity(entry))
      assert.equal(figures.capacity, capacity)
      assert.equal(figures.used, item.id === one.id ? 50_000 : undefined, 'La ocupación medida con otro modelo no se reutiliza')
    }
  } finally {
    globalThis.fetch = native
    await catalog.close()
    db.close()
  }
}

async function main() {
  figures()
  await retries()
  await progressRules()
  app.disableHardwareAcceleration()
  await app.whenReady()
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cas-context-panel-test-')))
  const profile = path.join(base, 'perfil'), folder = path.join(base, 'carpeta')
  for (const dir of [profile, folder]) await mkdir(dir)
  await capacities(base)
  await providerModels(base)
  app.setPath('userData', profile)

  const servers: Server[] = []
  await writeFile(path.join(folder, 'grande.txt'), 'dato '.repeat(1_600))
  /** What the interface had received when each request of the slow model arrived. */
  let slowCalls = 0, onSlowRequest = () => {}
  const fixture = async (mode: Mode) => {
    const requests: any[] = []
    const server = createServer(async (request, response) => {
      if (request.url === '/v1/models') return void response.end(JSON.stringify({ data: [{ id: 'fixture-chat' }] }))
      if (request.url === '/api/experimental/model-recommendations') return void response.writeHead(404).end()
      if (request.url === '/api/show') return void response.end(JSON.stringify({ capabilities: ['completion', 'tools'], model_info: { 'general.architecture': 'x', 'x.context_length': 32000 } }))
      if (request.url === '/api/ps') return void response.end(JSON.stringify({ models: [] }))
      let input = ''
      for await (const chunk of request) input += chunk
      const body = JSON.parse(input)
      if (!input.includes('Generate a short conversation title')) requests.push(body)
      if (mode === 'reject' && body.stream_options) {
        response.writeHead(400, { 'Content-Type': 'application/json' })
        return void response.end(JSON.stringify({ error: { message: 'Unrecognized request argument supplied: stream_options' } }))
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      if (mode === 'slow' && !input.includes('Generate a short conversation title')) {
        onSlowRequest()
        const chunk = (delta: object, finish: string | null = null) => response.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat', choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n')
        if (++slowCalls === 1) chunk({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: 'grande.txt' }) } }] }, 'tool_calls')
        else {
          for (let i = 0; i < 14 && !response.destroyed; i++) {
            await delay(250)
            chunk(i < 6 ? { reasoning_content: 'pienso '.repeat(120) } : { content: 'texto '.repeat(120) })
          }
          chunk({}, 'stop')
        }
        return void response.end('data: [DONE]\n\n')
      }
      const write = (value: object) => response.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat', ...value }) + '\n\n')
      write({ choices: [{ index: 0, delta: { content: 'listo' }, finish_reason: 'stop' }] })
      // Each request reports a little more, so two branches never have the same figure.
      const prompt = 2900 + 100 * requests.length
      if (mode === 'usage' && body.stream_options?.include_usage) write({ choices: [], usage: { prompt_tokens: prompt, completion_tokens: 40, total_tokens: prompt + 40 } })
      response.end('data: [DONE]\n\n')
    })
    servers.push(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    return { requests, url: 'http://127.0.0.1:' + address.port + '/v1' }
  }

  const db = openDatabase(profile)
  const repo = repositories(db)
  const catalog = await createCatalog(() => {}, repo)
  try {
    const add = async (mode: Mode) => {
      const server = await fixture(mode)
      const configured = (await catalog.request({ action: 'endpoint', name: mode, kind: 'ollama', url: server.url })).catalog!
      const model = configured.models.find(item => item.modelId === 'fixture-chat' && !repo.enabledModels().includes(item.id))!
      repo.setModel(model.id, true)
      return { ...server, model: model.id, provider: model.provider }
    }
    const reporting = await add('usage'), silent = await add('omit'), refusing = await add('reject')
    const deltas: ChatDelta[] = []
    const execution = localExecutionService(executionProtection(profile), { grantStore: () => sqliteGrantStore(db) })
    const folders = localFolders(db, undefined, undefined, id => { execution.revokeFolder(id) })
    const spaces = workspaces(db, folders)
    const code = chatService(profile, repo, catalog.chatModel, delta => { deltas.push(delta) },
      { prepare: (id, folderIds) => execution.prepare(spaces, id, { environmentId: 'local', mode: 'local-trusted', folderIds }, false, true), closeSession: execution.closeSession }, 'code')
    const chat = chatService(profile, repo, catalog.chatModel, () => {})
    const picked = await folders.select(async () => folder, async () => true)
    assert('folder' in picked)
    const scope = { folderIds: [picked.folder.selection.folderId], mode: 'Automático' as const }
    const send = (id: string, model: string, text = 'hola'): ChatRequest => ({ action: 'send', id, model, effort: '', text, scope })

    // Reported usage: the occupancy is the provider's figure and is not an estimate.
    const id = randomUUID()
    const first = await code.request(send(id, reporting.model))
    assert.equal(first.error, undefined)
    assert.equal(reporting.requests[0].stream_options.include_usage, true)
    assert.deepEqual({ tokens: first.context!.tokens, estimated: first.context!.estimated, model: first.context!.model }, { tokens: 3040, estimated: false, model: reporting.model })
    assert(first.context!.parts!.system > 0 && first.context!.parts!.tools > 0 && first.context!.parts!.messages > 0, 'Pi guarda el prompt y las herramientas')
    const live = deltas.flatMap(delta => delta.kind === 'context' ? [delta] : [])
    assert(live.length && live.every(delta => delta.run === first.runs![0]!.id))
    assert.deepEqual((await code.request({ action: 'read', id })).context, first.context, 'Reapertura')

    // No usage: Pi's own estimate.
    const silentId = randomUUID()
    const estimated = await code.request(send(silentId, silent.model))
    assert.equal(estimated.context!.estimated, true)
    const parts = estimated.context!.parts!
    assert(Math.abs(estimated.context!.tokens! - (parts.messages + parts.system + parts.tools)) <= 3, 'La estimación incluye sistema y herramientas sin contarlos dos veces')

    // Refused option: the run succeeds with one retry, and the next one does not ask again.
    const refusedId = randomUUID()
    const retried = await code.request(send(refusedId, refusing.model))
    assert.equal(retried.error, undefined); assert.equal(retried.context!.estimated, true)
    assert.deepEqual(refusing.requests.map(body => !!body.stream_options), [true, false])
    await code.request(send(refusedId, refusing.model, 'otra'))
    assert.deepEqual(refusing.requests.map(body => !!body.stream_options), [true, false, false])
    await catalog.request({ action: 'endpoint', id: refusing.provider, name: 'reject', kind: 'ollama', url: refusing.url })
    await code.request(send(refusedId, refusing.model, 'después de editar'))
    assert.deepEqual(refusing.requests.slice(3).map(body => !!body.stream_options), [true, false], 'Editar el endpoint invalida lo recordado')

    // Each branch has its own figure.
    const branchId = randomUUID()
    const one = await code.request(send(branchId, reporting.model))
    const answer = one.messages!.at(-1)!.id!
    const two = await code.request({ action: 'retry', id: branchId, model: reporting.model, effort: '', response: answer, scope })
    assert.equal(two.error, undefined); assert.notEqual(two.context!.tokens, one.context!.tokens)
    const back = await code.request({ action: 'select', id: branchId, response: two.messages!.at(-1)!.id!, target: answer })
    assert.deepEqual(back.context, one.context)

    // Live: after the message, after the tool result, while reasoning and answering, and reconciled at the end.
    const slow = await add('slow')
    const liveId = randomUUID()
    const seen: { at: number; value: ContextSnapshot }[] = []
    const atRequest: number[] = []
    const watched = chatService(profile, repo, catalog.chatModel, delta => { if (delta.kind === 'context') seen.push({ at: performance.now(), value: delta.context }) },
      { prepare: (id, folderIds) => execution.prepare(spaces, id, { environmentId: 'local', mode: 'local-trusted', folderIds }, false, true), closeSession: execution.closeSession }, 'code')
    onSlowRequest = () => { atRequest.push(seen.length) }
    const done = await watched.request(send(liveId, slow.model, 'leé el archivo'))
    assert.equal(done.error, undefined)
    assert(atRequest[0]! >= 1, 'La cifra incluye el mensaje antes de que el modelo responda')
    assert(seen[atRequest[1]! - 1]!.value.tokens! > seen[atRequest[0]! - 1]!.value.tokens! + 1_500, 'El resultado de la herramienta entra antes de la llamada siguiente')
    const during = seen.slice(atRequest[1]!, -1)
    assert(during.length >= 2 && during.length <= 5, 'Actualizaciones durante la respuesta: ' + during.length)
    assert(during.every((item, i) => item.value.estimated && (!i || item.value.tokens! > during[i - 1]!.value.tokens! && item.at - during[i - 1]!.at >= 990)))
    const final = seen.at(-1)!.value
    assert(final.tokens! >= during.at(-1)!.value.tokens!, 'Lo parcial no se suma dos veces')
    assert.deepEqual(final, done.context)
    assert(seen.every((item, i) => !i || JSON.stringify(item.value) !== JSON.stringify(seen[i - 1]!.value)), 'Sin eventos repetidos')
    const sessions = path.join(profile, 'pi-cas-v1', 'code', 'sessions')
    const file = (await readdir(sessions)).find(name => name.endsWith('_' + liveId + '.jsonl'))!
    assert.equal((await readFile(path.join(sessions, file), 'utf8')).split('"cas.context"').length - 1, 1, 'Una sola escritura por ejecución')

    // Cancelling in the middle of an answer: nothing provisional arrives afterwards.
    slowCalls = 1; atRequest.length = 0
    const cancelled = watched.request(send(liveId, slow.model, 'otra vez'))
    while (!atRequest.length) await delay(20)
    await delay(1_300)
    await watched.request({ action: 'stop', id: liveId })
    await cancelled
    const count = seen.length
    await delay(1_200)
    assert.equal(seen.length, count)

    // Cost with a long conversation: one reading at a boundary, and one estimate of a large partial answer.
    const long = SessionManager.inMemory()
    for (let i = 0; i < 1_500; i++) {
      long.appendMessage({ role: 'user', content: 'pregunta '.repeat(100), timestamp: i })
      long.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'respuesta '.repeat(300) }], api: 'openai-completions', provider: 'x', model: 'x', stopReason: 'stop', timestamp: i,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } })
    }
    const time = (work: () => void) => { const start = performance.now(); for (let i = 0; i < 20; i++) work(); return (performance.now() - start) / 20 }
    const resolved = await catalog.chatModel(reporting.model, '', new AbortController().signal)
    assert(resolved.model && resolved.runtime)
    const { session } = await createAgentSession({ cwd: base, agentDir: base, sessionManager: long, settingsManager: SettingsManager.inMemory(),
      modelRuntime: resolved.runtime as ModelRuntime, model: resolved.model, noTools: 'all' })
    // A whole boundary as Main does it: Pi's own count and its division into parts.
    const boundary = time(() => { contextSnapshot(long, 'm', session.getContextUsage()?.tokens) })
    session.dispose()
    const huge = { role: 'assistant', content: [{ type: 'thinking', thinking: 'x'.repeat(400_000) }] } as never
    const probe = contextProgress(() => ({ model: 'm', tokens: 1, estimated: true, parts: { messages: 1, system: 0, tools: 0 } }), () => {}, () => true, (() => { let clock = 0; return () => clock += 2_000 })())
    probe.settle()
    const streaming = time(() => { probe.partial(huge) })
    console.log(`Costo con 3000 mensajes: ${boundary.toFixed(1)} ms por límite; respuesta parcial de 400 mil caracteres: ${streaming.toFixed(3)} ms`)
    assert(boundary < 100 && streaming < 5)

    // Chat has no meter.
    assert.equal((await chat.request({ action: 'send', id: randomUUID(), model: reporting.model, effort: '', text: 'hola' })).context, undefined)

    // Anything added or compacted after the measurement leaves it out of date.
    const manager = SessionManager.inMemory()
    manager.appendMessage({ role: 'user', content: 'hola', timestamp: 1 })
    saveContext(manager, 'm', 100)
    assert.equal(readContext(manager)!.tokens, 100)
    manager.appendMessage({ role: 'user', content: 'más', timestamp: 2 })
    assert.equal(readContext(manager), undefined)
    saveContext(manager, 'm', 200)
    manager.appendCompaction('resumen', manager.getBranch()[0]!.id, 200)
    assert.equal(readContext(manager), undefined)
    // Reasoning in the answer makes the occupancy an estimate even when the provider does not count it apart, and a
    // measurement saved as reported before this rule reads as estimated, without rewriting it.
    const thought = SessionManager.inMemory()
    const reply = (content: any[]) => thought.appendMessage({ role: 'assistant', content, api: 'openai-completions', provider: 'x', model: 'x', stopReason: 'stop', timestamp: 3,
      usage: { input: 90, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } })
    reply([{ type: 'text', text: 'listo' }])
    assert.equal(contextSnapshot(thought, 'm', 100).estimated, false)
    reply([{ type: 'thinking', thinking: 'pienso' }, { type: 'text', text: 'listo' }])
    assert.equal(contextSnapshot(thought, 'm', 100).estimated, true)
    thought.appendCustomEntry('cas.context', { model: 'm', tokens: 100, estimated: false })
    const stored = JSON.stringify(thought.getEntries())
    assert.equal(readContext(thought)!.estimated, true)
    assert.equal(JSON.stringify(thought.getEntries()), stored)
    // Right after a compaction Pi does not know the occupancy.
    assert.equal(contextSnapshot(manager, 'm', null).tokens, undefined)
    console.log('E5.1.8A: cifras, consumo informado y estimado, reintento sin stream_options, ramas y vigencia OK')
  } finally {
    await catalog.close()
    db.close()
    for (const server of servers) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
}

void main().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1) })
