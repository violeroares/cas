// E4.4.6: recovery of interrupted operations. CAS runs in a child Electron process that is really killed before the authorization, while the command runs
// and after it finished; another process reopens the same profile. The model is a local fixture: no inference, no credentials.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { createCatalog } from '../electron/catalog'
import { chatService } from '../electron/chat'
import { openDatabase } from '../electron/database'
import { operations, prepareRecovery, startOperation, endOperation, beginTrackedRun, unresolved } from '../electron/effect-journal'
import { sqliteGrantStore } from '../electron/execution-grants'
import { executionProtection } from '../electron/execution-protection'
import { resolveGitExecutable } from '../electron/git-executable'
import { localExecutionService } from '../electron/local-execution'
import { localFolders } from '../electron/local-folders'
import { repositories } from '../electron/repositories'
import { workspaces } from '../electron/workspaces'
import { worktreeLinks } from '../electron/worktree-links'
import { worktreeService } from '../electron/worktree-service'
import { worktreeSessions } from '../electron/worktree-session'
import type { ChatDelta, ChatReply, ChatRequest } from '../src/chat-contract'

interface Job { profile: string; request?: ChatRequest; port?: number; accept?: boolean; stopWhen?: string; quitWhen?: string; stopOnApproval?: boolean; switchMode?: boolean }
const emit = (tag: string, value: unknown) => process.stdout.write('\nCAS ' + tag + ' ' + JSON.stringify(value) + '\n')

/** One CAS process: it opens the profile, performs one request and reports it. It stays alive while the request does, so it can be killed. */
async function child(job: Job) {
  app.setPath('userData', job.profile)
  app.disableHardwareAcceleration()
  await app.whenReady()
  const db = openDatabase(job.profile), repo = repositories(db), protection = executionProtection(job.profile)
  const links = worktreeLinks(db)
  const execution = localExecutionService(protection, { worktrees: () => links, grantStore: () => sqliteGrantStore(db) })
  const folders = localFolders(db, undefined, undefined, id => { execution.revokeFolder(id) })
  const spaces = workspaces(db, folders)
  const service = worktreeService(protection, () => links)
  const sessions = worktreeSessions({ spaces: () => spaces, links: () => links, service: () => service, explorer: async () => '', terminal: async () => {} })
  const catalog = await createCatalog(() => {}, repo)
  try {
    if (!job.request) {
      const configured = (await catalog.request({ action: 'endpoint', name: 'Fixture', kind: 'ollama', url: 'http://127.0.0.1:' + job.port + '/v1' })).catalog!
      const model = configured.models.find(item => item.modelId === 'fixture-chat')!
      repo.setModel(model.id, true)
      const trusted: string[] = []
      for (const name of ['local', 'repo']) {
        const picked = await folders.select(async () => path.join(job.profile, '..', name), async () => true)
        assert('folder' in picked)
        trusted.push(picked.folder.selection.folderId)
      }
      emit('SETUP', { model: model.id, local: trusted[0], repo: trusted[1] })
      return
    }
    const request = job.request
    let answered = ''
    const code = chatService(job.profile, repo, catalog.chatModel, (delta: ChatDelta) => {
      if (delta.kind !== 'approval' || !delta.approval || delta.approval.token === answered) return
      answered = delta.approval.token
      emit('APPROVAL', delta.approval)
      // Ending CAS from the Task Manager can take the window down first: Main then stops the run while the card is on screen.
      if (job.stopOnApproval) void code.stop()
      // A mode change must never answer for an unconfirmed operation.
      if (job.switchMode) void code.request({ action: 'mode', id: request.id, mode: 'Automático' })
      if (job.accept !== undefined) setTimeout(() => void code.request({ action: 'approve', id: request.id, token: delta.approval!.token, accept: job.accept! }), job.switchMode ? 1500 : 0)
    }, { prepare: (id, folderIds, workspaceId) => execution.prepare(spaces, id, { environmentId: 'local', mode: 'local-trusted', ...(workspaceId ? { workspaceId } : { folderIds }) }, false, true),
      closeSession: execution.closeSession,
      ensureWorktree: input => sessions.ensure({ conversationId: input.conversationId, selection: { folderIds: input.folderIds }, baseRef: input.baseRef, hasHistory: input.hasHistory, signal: input.signal }) }, 'code')
    if (job.stopWhen) {
      const timer = setInterval(() => {
        if (!findMarker(job.stopWhen!)) return
        clearInterval(timer)
        void code.request({ action: 'stop', id: request.id })
      }, 100)
    }
    if (job.quitWhen) {
      // «Salir»: the same order as CAS, running commands first and then the conversations.
      const timer = setInterval(() => {
        if (!findMarker(job.quitWhen!)) return
        clearInterval(timer)
        void execution.shutdown().catch(() => {}).then(() => code.stop())
      }, 100)
    }
    emit('REPLY', await code.request(request))
    await code.stop()
  } finally {
    await execution.shutdown().catch(() => {})
    await catalog.close()
    db.close()
  }
}

/** The marker a long command leaves as soon as it is really running, wherever its working folder is (Local or Worktree). */
function findMarker(root: string, depth = 0): string | undefined {
  if (!existsSync(root) || depth > 4) return undefined
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory() && entry.name !== '.git') { const found = findMarker(full, depth + 1); if (found) return found }
    else if (entry.name === 'marca.txt' && statSync(full).size > 0) return full
  }
  return undefined
}

/** A process of one name started, directly or not, by the CAS process of this test. Nothing else is ever touched. */
function descendant(root: number, name: string) {
  const script = "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.Name }"
  const all = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).split(/\r?\n/).map(line => line.trim().split(' '))
  const owned = new Set([String(root)])
  for (let i = 0; i < 6; i++) for (const [pid, parentPid] of all) if (owned.has(parentPid!)) owned.add(pid!)
  const found = all.find(([pid, , image]) => pid !== String(root) && owned.has(pid!) && image === name)
  assert(found, 'No se encontró el proceso ' + name)
  return Number(found[0])
}

async function parent() {
  app.disableHardwareAcceleration()
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cas-effect-recovery-test-')))
  const profile = path.join(base, 'perfil')
  const local = path.join(base, 'local'), repoDir = path.join(base, 'repo')
  for (const dir of [profile, local, repoDir]) await mkdir(dir)
  const git = resolveGitExecutable()!
  const identity = { ...process.env, GIT_AUTHOR_NAME: 'CAS', GIT_AUTHOR_EMAIL: 'cas@example.invalid', GIT_COMMITTER_NAME: 'CAS', GIT_COMMITTER_EMAIL: 'cas@example.invalid' }
  const gitRun = (...args: string[]) => execFileSync(git, ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: repoDir, env: identity })
  gitRun('init', '-q', '-b', 'main')
  await writeFile(path.join(repoDir, 'README.md'), 'base\n'); gitRun('add', '.'); gitRun('commit', '-q', '-m', 'inicial')

  let calls: { name: string; args: Record<string, unknown>; text?: string }[] = []
  let hold = false, toolCallId = 0, held: (() => void) | undefined
  const bodies: { messages: { role: string; content?: unknown }[] }[] = []
  const server = createServer(async (request, response) => {
    if (request.url === '/v1/models') return void response.end(JSON.stringify({ data: [{ id: 'fixture-chat' }] }))
    if (request.url === '/api/experimental/model-recommendations') return void response.writeHead(404).end()
    if (request.url === '/api/show') return void response.end(JSON.stringify({ capabilities: ['completion', 'thinking', 'tools'], thinking: { values: ['low', 'medium', 'high'] } }))
    if (request.url === '/api/ps') return void response.end(JSON.stringify({ models: [] }))
    let input = ''
    for await (const chunk of request) input += chunk
    const title = input.includes('Generate a short conversation title')
    if (!title) bodies.push(JSON.parse(input))
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (delta: object, finish: string) => {
      response.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat', choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n')
      response.end('data: [DONE]\n\n')
    }
    const call = !title && calls.shift()
    if (call && call.text) response.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat', choices: [{ index: 0, delta: { content: call.text }, finish_reason: null }] }) + '\n\n')
    if (call) send({ tool_calls: [{ index: 0, id: 'call_' + ++toolCallId, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] }, 'tool_calls')
    else if (!title && hold) held?.()
    else send({ content: 'listo' }, 'stop')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')

  const running = new Set<ReturnType<typeof spawn>>()
  const cas = (job: Omit<Job, 'profile'>) => {
    const processHandle = spawn(process.execPath, [process.argv[1]!, 'child', JSON.stringify({ profile, ...job })], { stdio: ['ignore', 'pipe', 'pipe'] })
    running.add(processHandle)
    let output = ''
    const seen: { tag: string; value: any }[] = []
    processHandle.stdout!.on('data', chunk => {
      output += chunk
      for (let at = output.indexOf('\n'); at >= 0; at = output.indexOf('\n')) {
        const found = /^CAS (\w+) (.*)$/.exec(output.slice(0, at).trim())
        output = output.slice(at + 1)
        if (found) seen.push({ tag: found[1]!, value: JSON.parse(found[2]!) })
      }
    })
    let errors = ''
    processHandle.stderr!.on('data', chunk => { errors += chunk })
    const exited = once(processHandle, 'exit').then(() => { running.delete(processHandle) })
    const until = async (what: () => unknown, label: string) => {
      for (const limit = Date.now() + 60000; !what(); await new Promise(resolve => setTimeout(resolve, 50))) {
        if (Date.now() > limit || processHandle.exitCode !== null) { if (what()) break; throw new Error('No ocurrió: ' + label + '\n' + errors.slice(-3000) + JSON.stringify(seen)) }
      }
    }
    return {
      seen, until, pid: processHandle.pid!,
      async message(tag: string) { await until(() => seen.some(item => item.tag === tag), tag); return seen.find(item => item.tag === tag)!.value },
      async done() { await exited; return this },
      async kill() { processHandle.kill(); await exited },
    }
  }
  const reply = async (job: Omit<Job, 'profile'>) => { const run = cas(job); const value = await run.message('REPLY') as ChatReply; await run.done(); return { value, approvals: run.seen.filter(item => item.tag === 'APPROVAL').map(item => item.value) } }

  try {
    const setupRun = cas({ port: address.port })
    const setup = await setupRun.message('SETUP') as { model: string; local: string; repo: string }
    await setupRun.done()

    // Sessions written before the marks existed: a call without a result is never reported as not executed.
    const old = SessionManager.inMemory()
    old.appendMessage({ role: 'user', content: 'hola', timestamp: 1 })
    const assistant = (id: string) => ({ role: 'assistant' as const, content: [{ type: 'toolCall' as const, id, name: 'write', arguments: { path: 'a.txt', content: 'x' } }], api: 'openai-completions' as const, provider: 'x', model: 'x', stopReason: 'toolUse' as const, timestamp: 2, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } })
    old.appendMessage(assistant('viejo'))
    assert.equal(operations(old)[0]!.state, 'unconfirmed')
    const count = old.getEntries().length
    assert.equal(old.getEntries().length, count, 'derivar no escribe')
    prepareRecovery(old); const once1 = old.getEntries().length
    prepareRecovery(old); assert.equal(old.getEntries().length, once1, 'idempotente')
    assert.equal(unresolved(old).length, 1)
    // Finished and marked, but Pi never got the result: it is not presented as successful.
    const half = SessionManager.inMemory()
    half.appendMessage({ role: 'user', content: 'hola', timestamp: 1 })
    beginTrackedRun(half); half.appendMessage(assistant('medio')); startOperation(half, 'medio', ['file:a'], false); endOperation(half, 'medio')
    assert.equal(operations(half)[0]!.state, 'unknown')
    // Stopped before starting: it does not matter whether CAS lived long enough to add its own mark.
    const stoppedEarly = SessionManager.inMemory()
    stoppedEarly.appendMessage({ role: 'user', content: 'hola', timestamp: 1 })
    beginTrackedRun(stoppedEarly); stoppedEarly.appendMessage(assistant('corte'))
    stoppedEarly.appendMessage({ role: 'toolResult', toolCallId: 'corte', toolName: 'write', isError: true, timestamp: 3, content: [{ type: 'text', text: 'Operation aborted' }] })
    assert.equal(operations(stoppedEarly)[0]!.state, 'not-run')

    const only = process.argv[2]
    for (const environment of (['Local', 'Worktree'] as const).filter(name => !only || name === only)) {
      const folder = environment === 'Local' ? setup.local : setup.repo
      const root = environment === 'Local' ? local : repoDir
      const scope = (mode: 'Manual' | 'Automático') => ({ folderIds: [folder], mode, ...(environment === 'Worktree' ? { worktree: { baseRef: 'main' } } : {}) })
      const send = (id: string, text: string, mode: 'Manual' | 'Automático' = 'Automático') => ({ action: 'send' as const, id, model: setup.model, effort: 'high', text, scope: scope(mode) })
      const read = async (id: string) => (await reply({ request: { action: 'read', id } })).value
      const block = (value: ChatReply) => value.messages!.flatMap(message => message.blocks ?? []).find(item => item.kind === 'denied')
      const said = () => JSON.stringify(bodies.at(-1)!.messages)

      // 1. Killed while waiting for the authorization: it certainly did not run.
      const first = randomUUID()
      calls = [{ name: 'write', args: { path: 'nunca.txt', content: 'x' } }]
      const pending = cas({ request: send(first, 'escribí', 'Manual') })
      await pending.message('APPROVAL'); await pending.kill()
      const before = await read(first)
      assert.equal(block(before)?.kind === 'denied' && (block(before) as { interrupted?: string }).interrupted, 'not-run', environment + ': antes de autorizar')
      assert.equal(before.messages!.at(-1)!.retryable === false, false, 'sin efectos posibles se puede reintentar')
      assert.equal((await reply({ request: send(first, 'seguí') })).value.error, undefined)
      assert(said().includes('it did not run'), 'El agente recibe que no se ejecutó')
      assert(!said().includes('No result provided'))

      // 1b. The window dies before the main process while the card waits: the run is stopped and still nothing ran (manual validation, 2026-12-19).
      const cancelled = randomUUID()
      calls = [{ name: 'powershell', args: { command: 'Set-Content -LiteralPath "sin-autorizar.txt" -Value x' } }]
      assert((await reply({ request: send(cancelled, 'ejecutá', 'Manual'), stopOnApproval: true })).value.cancelled)
      const stoppedCard = await read(cancelled)
      assert.equal((block(stoppedCard) as { interrupted?: string } | undefined)?.interrupted, 'not-run', environment + ': detenida con la tarjeta a la vista')
      assert.equal((await reply({ request: send(cancelled, 'seguí') })).value.error, undefined)
      assert.equal((block(await read(cancelled)) as { interrupted?: string } | undefined)?.interrupted, 'not-run', 'se conserva al continuar')

      // 2. Killed while the command runs: unknown result.
      const second = randomUUID()
      const command = 'Set-Content -Path marca.txt -Value 1; Start-Sleep -Seconds 60'
      calls = [{ name: 'powershell', args: { command }, text: 'Voy a ejecutarlo.' }]
      const executing = cas({ request: send(second, 'ejecutá'), accept: true })
      await executing.until(() => findMarker(root), 'el comando en ejecución')
      await executing.kill()
      const marker = findMarker(root)!
      const sessionFiles = () => readdirSync(profile, { recursive: true }).map(String).filter(name => name.endsWith('.jsonl')).sort().map(name => name + ':' + readFileSync(path.join(profile, name), 'utf8').length).join('|')
      const untouched = sessionFiles(), stamp = statSync(marker).mtimeMs
      for (let i = 0; i < 2; i++) {
        const opened = await read(second)
        assert.equal((block(opened) as { interrupted?: string }).interrupted, 'unknown', environment + ': durante la ejecución')
        assert.equal(opened.messages!.at(-1)!.retryable, false)
      }
      assert.equal(sessionFiles(), untouched, 'abrir no escribe en la sesión')
      assert.equal(statSync(marker).mtimeMs, stamp, 'abrir no ejecuta nada')
      const response = (await read(second)).messages!.at(-1)!.id
      assert((await reply({ request: { action: 'retry', id: second, model: setup.model, effort: 'high', response, scope: scope('Automático') } })).value.error, 'Reintentar rechazado')

      // The agent is told the truth once, and the same operation written differently is stopped and then asked even in Automático.
      const equivalent = 'set-content   -Path "marca.txt" -Value 1; Start-Sleep -Seconds 60'
      calls = [{ name: 'powershell', args: { command: equivalent } }, { name: 'read', args: { path: 'marca.txt' } }, { name: 'powershell', args: { command: equivalent } }]
      const denied = await reply({ request: send(second, 'repetí'), accept: false, switchMode: true })
      assert.equal(denied.value.error, undefined)
      assert(said().includes('result is unknown') && said().includes('CAS notice'), 'El agente recibe el resultado desconocido')
      assert(said().includes('Verificá primero el estado real'), 'Primero se pide verificar')
      assert.equal(denied.approvals.length, 1, environment + ': una sola autorización, también en Automático')
      assert(denied.approvals[0].description.startsWith('Repite una operación sin resultado confirmado'))
      assert.equal(denied.approvals[0].always, undefined)
      assert.equal(said().split('CAS notice').length - 1, 1, 'un solo aviso')
      // Another tool touching the same file, after restarting and in Manual, is the same protected operation.
      calls = [{ name: 'read', args: { path: 'marca.txt' } }, { name: 'write', args: { path: 'marca.txt', content: '2' } }]
      const other = await reply({ request: send(second, 'escribilo'), accept: false })
      assert.equal(other.approvals.length, 1, environment + ': write sobre el mismo archivo')
      assert.equal(said().split('CAS notice').length - 1, 1, 'el aviso no se duplica')
      // Authorizing part of it runs that part; the rest of the interrupted command stays protected until it is repeated whole.
      calls = [{ name: 'read', args: { path: 'marca.txt' } }, { name: 'powershell', args: { command: 'Set-Content -Path marca.txt -Value 3' } }]
      assert.equal((await reply({ request: send(second, 'solo escribí'), accept: true })).approvals.length, 1)
      calls = [{ name: 'read', args: { path: 'marca.txt' } }, { name: 'write', args: { path: 'marca.txt', content: '4' } }]
      assert.equal((await reply({ request: send(second, 'otra vez'), accept: false })).approvals.length, 1, 'sigue protegida')
      // Unrelated work is not affected.
      calls = [{ name: 'write', args: { path: 'aparte.txt', content: 'y' } }]
      assert.equal((await reply({ request: send(second, 'otra cosa'), accept: false })).approvals.length, 0)

      // 3. Killed after it finished: the recorded result is shown as usual.
      const third = randomUUID()
      calls = [{ name: 'write', args: { path: 'terminado.txt', content: 'ok' } }]
      hold = true
      const answered = new Promise<void>(resolve => { held = resolve })
      const finishing = cas({ request: send(third, 'escribí') })
      await answered
      await finishing.kill()
      hold = false
      assert.equal(block(await read(third)), undefined, environment + ': resultado registrado')
      assert.equal((await reply({ request: send(third, 'seguí') })).value.error, undefined)
      assert(!said().includes('CAS notice') && !said().includes('result is unknown'))

      // 4. Stop during the command: started and cut, so unknown.
      await rm(findMarker(root)!)
      const fourth = randomUUID()
      calls = [{ name: 'powershell', args: { command } }]
      const stopped = await reply({ request: send(fourth, 'ejecutá'), accept: true, stopWhen: root })
      assert(stopped.value.cancelled)
      assert.equal((block(await read(fourth)) as { interrupted?: string }).interrupted, 'unknown', environment + ': Detener')
      await rm(findMarker(root)!)
      // 5. Quitting during the command: the same as above.
      const fifth = randomUUID()
      calls = [{ name: 'powershell', args: { command } }]
      await reply({ request: send(fifth, 'ejecutá'), accept: true, quitWhen: root })
      assert.equal((block(await read(fifth)) as { interrupted?: string }).interrupted, 'unknown', environment + ': Salir')
      await rm(findMarker(root)!)
      // 6. Ending CAS from the Task Manager: the processes running the command die first, while the main one is still alive.
      // It was recorded as a finished result (manual validation, 2026-12-19).
      for (const victim of ['windows-job-helper.exe', 'powershell.exe']) {
        const id = randomUUID()
        calls = [{ name: 'powershell', args: { command } }]
        hold = true
        const answered = new Promise<void>(resolve => { held = resolve })
        const closing = cas({ request: send(id, 'ejecutá'), accept: true })
        await closing.until(() => findMarker(root), 'el comando en ejecución')
        const pid = descendant(closing.pid, victim)
        process.kill(pid)
        // With the helper gone CAS saves what it got and asks the model again; with only PowerShell gone, CAS is ended right behind it.
        if (victim === 'windows-job-helper.exe') await answered
        else await new Promise(resolve => setTimeout(resolve, 300))
        await closing.kill()
        hold = false
        const reopened = await read(id)
        assert.equal((block(reopened) as { interrupted?: string } | undefined)?.interrupted, 'unknown', environment + ': termina primero ' + victim)
        assert.equal((await reply({ request: send(id, 'seguí') })).value.error, undefined)
        assert(said().includes('CAS notice') && said().includes('result is unknown'))
        await rm(findMarker(root)!)
      }
      console.log('E4.4.6 ' + environment + ': antes de autorizar, durante y después de ejecutar, Detener, Salir, reapertura y repetición OK')
    }
  } finally {
    for (const processHandle of running) processHandle.kill()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
}

const job = process.argv[2] === 'child' ? JSON.parse(process.argv[3]!) as Job : undefined
void (job ? child(job) : parent()).then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1) })
