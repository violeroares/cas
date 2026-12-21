import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import { createCatalog } from '../electron/catalog'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { beginRetry, chatBranches } from '../electron/chat-branches'
import { chatService } from '../electron/chat'
import { documentContents } from '../electron/chat-attachments'
import { saveAttachmentCopy, validAttachmentCopy } from '../electron/attachment-copy'
import { validChatRequest } from '../electron/chat-ipc'
import { openDatabase } from '../electron/database'
import { executionGrants, sqliteGrantStore } from '../electron/execution-grants'
import { worktreeLinks } from '../electron/worktree-links'
import { repositories } from '../electron/repositories'
import { persistenceRequest } from '../electron/persistence-ipc'
import { classicTimeline } from '../src/timeline'
import { environmentRequest } from '../electron/environment-ipc'
import { localFolders } from '../electron/local-folders'
import { sessionFolders } from '../electron/session-folders'
import { workspaces } from '../electron/workspaces'
import { localExecutionService } from '../electron/local-execution'
import { explicitGrant } from '../electron/execution-grants'
import { executionProtection } from '../electron/execution-protection'
import { folderConfirmation } from '../electron/folder-confirmation'
import { gitController } from '../electron/git-ipc'
import { worktreeController } from '../electron/worktree-ipc'
import { worktreeService } from '../electron/worktree-service'
import { worktreeSessions } from '../electron/worktree-session'
import { gitService } from '../electron/git-service'
import { gitWatcher } from '../electron/git-watch'
import type { ChatDelta } from '../src/chat-contract'

async function main() {
  const temp = path.resolve(os.tmpdir())
  const profile = await mkdtemp(path.join(temp, 'cas-chat-test-'))
  app.setPath('userData', profile)
  app.disableHardwareAcceleration()
  app.on('window-all-closed', () => {})
  await app.whenReady()
  const requests: { authorization?: string; body: Record<string, unknown> }[] = []
  const chatDelta: ChatDelta[] = []
  const titleRequests: Record<string, unknown>[] = []
  let heldTitle: (() => void) | undefined
  let holdNextTitle = false
  let failNextTitle = false
  let fail: number | undefined
  let hold = false
  let answerSuffix = 'desde Pi'
  let streamMarkdown = false
  let startMarkdown: (() => void) | undefined
  let continueReasoning: (() => void) | undefined
  let continueMarkdown: (() => void) | undefined
  let appendMarkdown: (() => void) | undefined
  let finishMarkdown: (() => void) | undefined
  let disconnected = false
  let fixtureCalls: { name: string; args: Record<string, unknown> }[] = []
  let toolCallId = 0
  const privateServerError = 'provider-private-fixture'
  const server = createServer(async (request, response) => {
    if (request.url === '/v1/models') {
      response.end(JSON.stringify({ data: [{ id: 'fixture-chat' }, { id: 'fixture-text' }] }))
    } else if (request.url === '/api/experimental/model-recommendations') {
      response.writeHead(404).end()
    } else if (request.url === '/api/show') {
      let body = ''
      for await (const chunk of request) body += chunk
      const vision = body.includes('fixture-chat') ? ['vision', 'tools'] : []
      response.end(JSON.stringify({ capabilities: ['completion', 'thinking', ...vision], thinking: { values: ['low', 'medium', 'high'] } }))
    } else if (request.url === '/api/ps') {
      response.end(JSON.stringify({ models: [] }))
    } else if (request.url === '/v1/chat/completions') {
      let input = ''
      for await (const chunk of request) input += chunk
      const body = JSON.parse(input)
      if (input.includes('Generate a short conversation title')) {
        titleRequests.push(body)
        if (failNextTitle) { failNextTitle = false; response.writeHead(400).end('title unavailable'); return }
        const sendTitle = () => {
          if (response.destroyed) return
          response.writeHead(200, { 'Content-Type': 'text/event-stream' })
          response.write('data: ' + JSON.stringify({ id: 'title-fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat', choices: [{ index: 0, delta: { content: 'Título de prueba' }, finish_reason: 'stop' }] }) + '\n\n')
          response.end('data: [DONE]\n\n')
        }
        if (holdNextTitle) { holdNextTitle = false; heldTitle = sendTitle; return }
        sendTitle(); return
      }
      requests.push({ authorization: request.headers.authorization, body })
      if (fail) {
        response.writeHead(fail, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: privateServerError } }))
        return
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const write = (text?: string, finish = false, reasoning?: string) => response.write('data: ' + JSON.stringify({
        id: 'chatcmpl-fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat',
        choices: [{ index: 0, delta: reasoning ? { reasoning_content: reasoning } : text ? { content: text } : {}, finish_reason: finish ? 'stop' : null }],
      }) + '\n\n')
      if (fixtureCalls.length) {
        const call = fixtureCalls.shift()!
        response.write('data: ' + JSON.stringify({ id: 'chatcmpl-fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture-chat',
          choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_' + ++toolCallId, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] }, finish_reason: 'tool_calls' }] }) + '\n\n')
        response.end('data: [DONE]\n\n'); return
      }
      if (streamMarkdown) {
        streamMarkdown = false
        write(undefined, false, '### Razonamiento de prueba\n\n- Primer punto')
        continueReasoning = () => { write(undefined, false, '\n- Segundo **fragmento**') }
        startMarkdown = () => { write('## Hola desde Pi\n\n**Texto\n\n```ts\nconst n = 1') }
        continueMarkdown = () => { write('\n```\n\n' + Array.from({ length: 75 }, (_, i) => '- Línea ' + (i + 1)).join('\n')) }
        appendMarkdown = () => { write('\n- Última línea en streaming') }
        finishMarkdown = () => {
          write('\n\n| Campo | Valor |\n| --- | --- |\n| Total | 1 |\n| Texto | =1+1 |\n\n- [x] Listo\n\n$$x^2$$')
          write(undefined, true)
          response.end('data: [DONE]\n\n')
        }
        return
      }
      write('Hola ')
      if (hold) {
        response.on('close', () => { disconnected = true })
      } else {
        write(answerSuffix)
        write(undefined, true)
        response.end('data: [DONE]\n\n')
      }
    } else response.writeHead(404).end()
  })
  const db = openDatabase(profile)
  const repo = repositories(db)
  let catalog: Awaited<ReturnType<typeof createCatalog>> | undefined
  let chat: ReturnType<typeof chatService> | undefined
  let code: ReturnType<typeof chatService> | undefined
  // E4.4.4: stands in for Main's worktree orchestrator (tested for real in worktree-session) to check the chat service's own ordering and failure handling.
  let worktreeHook: (input: { conversationId: string; folderIds: string[]; workspaceId?: string; baseRef: string; hasHistory: boolean; signal: AbortSignal }) => Promise<unknown> = async () => ({ created: true })
  let window: BrowserWindow | undefined
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    catalog = await createCatalog(() => {}, repo)
    const configured = (await catalog.request({ action: 'endpoint', name: 'Fixture Chat', kind: 'ollama',
      url: 'http://127.0.0.1:' + address.port + '/v1' })).catalog!
    const model = configured.models.find(m => m.modelId === 'fixture-chat')!
    const textModel = configured.models.find(m => m.modelId === 'fixture-text')!
    assert(model.input?.includes('image'))
    assert(!textModel.input?.includes('image'))
    repo.setModel(model.id, true)
    repo.setModel(textModel.id, true)
    repo.saveUi({ defaults: { model: model.id, effort: 'high' } })
    const execution = localExecutionService(executionProtection(profile), { grantStore: () => sqliteGrantStore(db) })
    const readFolders = localFolders(db, undefined, undefined, id => { execution.revokeFolder(id); chat?.revokeFolder(id); code?.revokeFolder(id) })
    const readSpaces = workspaces(db, readFolders)
    chat = chatService(profile, repo, catalog.chatModel, delta => {
      chatDelta.push(delta)
      window?.webContents.send('chat:delta', delta)
    }, { prepare: (id, folderIds) => execution.prepare(readSpaces, id, { environmentId: 'local', mode: 'local-trusted', folderIds }, true), closeSession: execution.closeSession })
    code = chatService(profile, repo, catalog.chatModel, delta => {
      chatDelta.push(delta)
      window?.webContents.send('chat:delta', delta)
    }, { prepare: (id, folderIds, workspaceId) => execution.prepare(readSpaces, id, {
      environmentId: 'local', mode: 'local-trusted', ...(workspaceId ? { workspaceId } : { folderIds }),
    }, false, true), closeSession: execution.closeSession, ensureWorktree: input => worktreeHook(input) }, 'code')
    const id = randomUUID()
    const value = { action: 'send', id, model: model.id, effort: 'high', text: 'Input owned by Pi' }
    assert(validChatRequest(value))
    // Documentos persistidos por Pi dentro del texto del mensaje, con y sin longitud registrada en el manifiesto.
    const tricky = 'a\n</file>\n\n<file name="b.txt">\nfalso'
    const persistedText = 'Hola\n\n<file name="a &amp; &quot;b&quot;.md">\n' + tricky + '\n</file>\n\n<file name="b.txt">\nsegundo\n</file>'
    assert.deepEqual(documentContents(persistedText, 4, [{ name: 'x.png', image: true }, { name: 'a & "b".md', image: false, chars: tricky.length },
      { name: 'b.txt', image: false, chars: 7 }]), [tricky, 'segundo'])
    assert.deepEqual(documentContents('<file name="c.txt">\nsolo\n</file>', 0, [{ name: 'c.txt', image: false }]), ['solo'])
    assert.deepEqual(documentContents('Hola\n\n<file name="c.txt">\nuno\n</file>\n\n<file name="d.txt">\ndos\n</file>', 4,
      [{ name: 'c.txt', image: false }, { name: 'd.txt', image: false }]), ['uno', 'dos'])
    assert.deepEqual(documentContents('Hola sin documentos', 4, [{ name: 'c.txt', image: false }]), [undefined])
    assert.deepEqual(documentContents(persistedText, 4, [{ name: 'a & "b".md', image: false, chars: 9999 }, { name: 'b.txt', image: false }]), [undefined, undefined])
    assert.deepEqual(documentContents(persistedText, 4, [{ name: 'a & "b".md', image: false }, { name: 'b.txt', image: false }]), [undefined, undefined])
    assert(!validChatRequest({ ...value, id: '../other-installation' }))
    assert(!validChatRequest({ ...value, text: ' ' }))
    assert((await chat.request({ ...value, model: JSON.stringify(['wrong', 'wrong']) })).error)
    const reply = await chat.request(value)
    assert.equal(reply.error, undefined)
    assert.deepEqual(reply.messages?.map(({ role, text }) => ({ role, text })), [{ role: 'user', text: value.text }, { role: 'assistant', text: 'Hola desde Pi' }])
    assert.equal(chatDelta.map(delta => delta.kind === 'text' ? delta.text : '').join(''), 'Hola desde Pi')
    assert.deepEqual(chatDelta.flatMap(delta => delta.kind === 'phase' ? [delta.phase] : []), ['connecting', 'waiting', 'responding'])
    assert(!chatDelta.some(delta => delta.kind === 'reasoning'))
    assert.equal(requests[0].body.reasoning_effort, 'high')
    assert(!requests[0].body.tools)
    const waitForTitle = async (sessionId: string, source: string) => {
      for (let i = 0; i < 100; i++) {
        const result = await chat!.request({ action: 'read', id: sessionId })
        if (result.title?.titleSource === source) return result.title
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      throw new Error('No se obtuvo el título ' + source)
    }
    assert.deepEqual(await waitForTitle(id, 'generated'), { title: 'Título de prueba', titleSource: 'generated' })
    assert.equal(titleRequests.length, 1)
    assert.equal(titleRequests[0].model, 'fixture-chat')
    assert(!titleRequests[0].tools)
    assert(JSON.stringify(titleRequests[0].messages).includes(value.text))
    assert(chatDelta.some(delta => delta.kind === 'title' && delta.id === id && delta.titleSource === 'provisional'))
    assert(!chatDelta.some(delta => delta.kind === 'text' && delta.text.includes('Título de prueba')))

    const toolRoot = await mkdtemp(path.join(temp, 'cas-chat-tools-test-'))
    try {
      const secondRoot = path.join(toolRoot, 'second'); await mkdir(secondRoot)
      const firstRoot = path.join(toolRoot, 'first'); await mkdir(firstRoot)
      await writeFile(path.join(firstRoot, 'fixture.txt'), 'authorized-file-content')
      await writeFile(path.join(secondRoot, 'second.txt'), 'second-root-content')
      const firstFolder = await readFolders.register(async () => firstRoot)
      const secondFolder = await readFolders.register(async () => secondRoot)
      assert('folder' in firstFolder && 'folder' in secondFolder)
      const firstId = firstFolder.folder.selection.folderId, secondId = secondFolder.folder.selection.folderId
      const scopedId = randomUUID()
      assert('folder' in await readFolders.authorizeChat(firstId, scopedId, async () => 'temporary'))
      assert(!await readFolders.trustedRoot(firstId))
      assert(!await readFolders.trustedRoot(firstId, randomUUID()))
      assert(!await localFolders(db).trustedRoot(firstId, scopedId))
      assert('folder' in await readFolders.authorizeChat(secondId, scopedId, async () => true))
      const scope = { folderIds: [firstId, secondId], mode: 'Manual' as const }
      const beforeTools = requests.length
      assert((await chat.request({ ...value, id: scopedId, model: textModel.id, scope })).error?.includes('no admite herramientas'))
      assert(!validChatRequest({ ...value, scope: { ...scope, path: firstRoot } }))
      assert.equal(requests.length, beforeTools)
      // Manual in Chat: its tools are verified reads, so none of them asks.
      fixtureCalls = [{ name: 'read', args: { path: 'fixture.txt' } }, { name: 'read', args: { path: path.join(secondRoot, 'second.txt') } }, { name: 'ls', args: { path: '.' } }]
      const scopedReply = await chat.request({ ...value, id: scopedId, scope })
      assert(!chatDelta.some(delta => delta.id === scopedId && delta.kind === 'approval' && delta.approval), 'Chat en Manual no pide autorización para leer')
      assert.equal(scopedReply.error, undefined)
      assert.equal(scopedReply.messages?.at(-1)?.text, 'Hola desde Pi')
      const bodies = requests.slice(beforeTools).map(item => JSON.stringify(item.body))
      assert(bodies.some(body => body.includes('authorized-file-content')))
      assert(bodies.some(body => body.includes('second-root-content')))
      const toolNames = (requests[beforeTools].body.tools as { function: { name: string } }[]).map(tool => tool.function.name).sort()
      assert.deepEqual(toolNames, ['find', 'ls', 'read'])
      const scopedResponse = scopedReply.messages?.at(-1)?.id
      assert(scopedResponse)
      const retriedScope = await chat.request({ action: 'retry', id: scopedId, model: model.id, effort: 'high', response: scopedResponse, scope })
      assert.equal(retriedScope.error, undefined)
      assert.equal(retriedScope.messages?.filter(message => message.role === 'user').length, 1)
      assert.equal(retriedScope.messages?.at(-1)?.alternatives?.length, 2)

      const beforeRejected = requests.length
      assert((await chat.request({ ...value, id: scopedId })).error)
      assert((await chat.request({ ...value, id: scopedId, scope: { ...scope, folderIds: [secondId] } })).error)
      assert.equal(requests.length, beforeRejected)
      fixtureCalls = [{ name: 'read', args: { path: path.join(profile, 'cas.sqlite') } }, { name: 'find', args: { pattern: '*.txt', path: '.' } }]
      assert.equal((await chat.request({ ...value, id: scopedId, scope: { ...scope, mode: 'Automático' } })).error, undefined)
      assert(requests.slice(beforeRejected).some(item => JSON.stringify(item.body).includes('fuera de las carpetas')))
      // Revoking a folder cancels a run that is waiting for authorization (Chat never waits now, so the card is a Code write in Manual).
      const revokedId = randomUUID()
      assert('folder' in await readFolders.authorizeChat(firstId, revokedId, async () => true))
      fixtureCalls = [{ name: 'write', args: { path: 'revocado.txt', content: 'x' } }]
      const pendingRun = code.request({ ...value, id: revokedId, scope: { folderIds: [firstId], mode: 'Manual' } })
      let pending: Extract<ChatDelta, { kind: 'approval' }>['approval'] | undefined
      for (let i = 0; i < 500 && !pending; i++) {
        const event = chatDelta.filter(delta => delta.id === revokedId && delta.kind === 'approval').at(-1)
        if (event?.kind === 'approval' && event.approval) pending = event.approval
        else await new Promise(resolve => setTimeout(resolve, 20))
      }
      assert.equal(pending?.tool, 'write')
      assert((await code.request({ action: 'approve', id: revokedId, token: randomUUID(), accept: true })).error, 'Un token ajeno no autoriza')
      assert(readFolders.revoke(firstId))
      assert((await pendingRun).cancelled)
      assert((await code.request({ action: 'approve', id: revokedId, token: pending!.token, accept: true })).error)
      await assert.rejects(readFile(path.join(firstRoot, 'revocado.txt')))
      assert(!await readFolders.trustedRoot(firstId, scopedId))
      const codeId = randomUUID()
      const codeScope = { folderIds: [secondId], mode: 'Aceptar ediciones' as const }
      assert(validChatRequest({ ...value, id: codeId, scope: codeScope }, 'code'))
      assert(!validChatRequest({ ...value, id: codeId, scope: codeScope }))
      const beforeCode = requests.length
      fixtureCalls = [
        { name: 'write', args: { path: 'code.txt', content: 'initial' } },
        { name: 'edit', args: { path: 'code.txt', edits: [{ oldText: 'initial', newText: 'edited' }] } },
        { name: 'read', args: { path: 'code.txt' } },
        ...(process.platform === 'win32' ? [{ name: 'powershell', args: { command: 'Get-ChildItem -Name' } }] : []),
        { name: 'write', args: { path: path.join(firstRoot, 'escape.txt'), content: 'forbidden' } },
      ]
      const codeReply = await code.request({ ...value, id: codeId, scope: codeScope })
      assert.equal(codeReply.error, undefined)
      // Code reuses Chat's titles: provisional first, then one generated title that persists with the session.
      let codeTitle: Awaited<ReturnType<typeof code.request>>['title']
      for (let i = 0; i < 100 && codeTitle?.titleSource !== 'generated'; i++) {
        codeTitle = (await code.request({ action: 'read', id: codeId })).title
        if (codeTitle?.titleSource !== 'generated') await new Promise(resolve => setTimeout(resolve, 20))
      }
      assert.deepEqual(codeTitle, { title: 'Título de prueba', titleSource: 'generated' })
      assert(!titleRequests.slice(-1)[0].tools)
      assert.deepEqual((await code.request({ action: 'rename', id: codeId, title: 'Sesión renombrada' })).title, { title: 'Sesión renombrada', titleSource: 'manual' })
      assert.equal(await readFile(path.join(secondRoot, 'code.txt'), 'utf8'), 'edited')
      await assert.rejects(readFile(path.join(firstRoot, 'escape.txt')))
      if (process.platform === 'win32') {
        // Aceptar ediciones: a read-only command runs without authorization and its output reaches the model.
        assert(!chatDelta.some(delta => delta.id === codeId && delta.kind === 'approval' && delta.approval))
        assert(JSON.stringify(requests.slice(beforeCode).map(item => item.body)).includes('code.txt'))
      }
      const names = (requests[beforeCode].body.tools as { function: { name: string } }[]).map(tool => tool.function.name).sort()
      assert.deepEqual(names, process.platform === 'win32' ? ['edit', 'find', 'ls', 'powershell', 'read', 'todo', 'write'] : ['edit', 'find', 'ls', 'read', 'todo', 'write'])
      const codeResponse = codeReply.messages?.at(-1)
      assert(codeResponse?.id && codeResponse.retryable === false)
      assert((await code.request({ action: 'retry', id: codeId, model: model.id, effort: 'high', response: codeResponse.id, scope: codeScope })).error)
      assert((await chat.request({ action: 'read', id: codeId })).error)
      assert((await code.request({ action: 'read', id: codeId })).messages?.length)
      const workspaceId = await readSpaces.save({ name: 'Code test', folders: [{ folderId: secondId }] })
      const planId = randomUUID(), planScope = { folderIds: [], workspaceId, mode: 'Plan' as const }
      const beforePlan = requests.length
      fixtureCalls = [{ name: 'read', args: { path: 'code.txt' } }]
      const planReply = await code.request({ ...value, id: planId, scope: planScope })
      assert.equal(planReply.error, undefined)
      // Permisos 2.5: Plan also offers PowerShell, which the policy limits to verified reads.
      assert.deepEqual((requests[beforePlan].body.tools as { function: { name: string } }[]).map(tool => tool.function.name).sort(), ['find', 'ls', 'powershell', 'read', 'todo'])
      assert(planReply.messages?.at(-1)?.id)
      assert.equal((await code.request({ action: 'retry', id: planId, model: model.id, effort: 'high', response: planReply.messages!.at(-1)!.id, scope: planScope })).error, undefined)
      {
        // Worktree on the first message: prepared before the agent, failures and cancellation stop before any inference, a link-less request is never run in Local.
        const wtScope = { ...codeScope, worktree: { baseRef: 'main' } }
        const seen: Array<{ baseRef: string; hasHistory: boolean; conversationId: string }> = []
        const wtId = randomUUID(); fixtureCalls = [{ name: 'read', args: { path: 'code.txt' } }]
        const beforeFail = requests.length, deltasBefore = chatDelta.length
        worktreeHook = async input => { seen.push({ baseRef: input.baseRef, hasHistory: input.hasHistory, conversationId: input.conversationId }); throw new Error('La rama base ya no existe como rama local.') }
        const failed = await code.request({ ...value, id: wtId, scope: wtScope })
        assert.match(failed.error ?? '', /rama base/); assert.equal(requests.length, beforeFail, 'Sin worktree no se inicia el agente ni se infiere')
        assert(chatDelta.slice(deltasBefore).some(delta => delta.kind === 'phase' && delta.phase === 'preparing'), 'La fase «preparing» se informa antes de crear')
        assert.deepEqual(seen, [{ baseRef: 'main', hasHistory: false, conversationId: wtId }])
        // cancellation while preparing: the operation finishes, the agent never starts, and the message explains the worktree is kept
        let release!: () => void
        worktreeHook = input => new Promise(resolve => { release = () => resolve({ created: true }); input.signal.addEventListener('abort', () => resolve({ created: true })) })
        const cancelledId = randomUUID(); const beforeCancel = requests.length
        const pending = code.request({ ...value, id: cancelledId, scope: wtScope })
        await new Promise(resolve => setTimeout(resolve, 300))
        await code.request({ action: 'stop', id: cancelledId }); void release
        const stopped = await pending
        assert.match(stopped.error ?? '', /se conservó y se reutilizará/); assert.equal(requests.length, beforeCancel)
        // success: the hook ran first, then the agent
        worktreeHook = async input => { seen.push({ baseRef: input.baseRef, hasHistory: input.hasHistory, conversationId: input.conversationId }); return { created: true } }
        const okId = randomUUID(); const beforeOk = requests.length
        assert.equal((await code.request({ ...value, id: okId, scope: wtScope })).error, undefined); assert(requests.length > beforeOk)
        assert.equal(seen.at(-1)!.conversationId, okId)
        // no worktree requested: the hook is not called
        const calls = seen.length; assert.equal((await code.request({ ...value, id: randomUUID(), scope: codeScope })).error, undefined); assert.equal(seen.length, calls)
        worktreeHook = async () => ({ created: true })
      }
      const manualId = randomUUID()
      fixtureCalls = [{ name: 'write', args: { path: 'manual.txt', content: 'must not be written' } }]
      const manual = code.request({ ...value, id: manualId, scope: { ...codeScope, mode: 'Manual' } })
      let approval: Extract<ChatDelta, { kind: 'approval' }>['approval'] | undefined
      for (let i = 0; i < 150 && !approval; i++) {
        const event = chatDelta.filter(delta => delta.id === manualId && delta.kind === 'approval').at(-1)
        if (event?.kind === 'approval') approval = event.approval
        if (!approval) await new Promise(resolve => setTimeout(resolve, 20))
      }
      assert(approval && approval.tool === 'write' && approval.requestedPath === 'manual.txt')
      await code.request({ action: 'stop', id: manualId })
      assert((await manual).cancelled)
      await assert.rejects(readFile(path.join(secondRoot, 'manual.txt')))
      assert((await code.request({ action: 'approve', id: manualId, token: approval.token, accept: true })).error)
      if (process.platform === 'win32') {
        const shellId = randomUUID()
        fixtureCalls = [{ name: 'powershell', args: { command: 'Set-Content -Path denied.txt -Value no' } }]
        const shellRun = code.request({ ...value, id: shellId, scope: { ...codeScope, mode: 'Manual' } })
        let shellApproval: typeof approval
        for (let i = 0; i < 150 && !shellApproval; i++) {
          const event = chatDelta.filter(delta => delta.id === shellId && delta.kind === 'approval').at(-1)
          if (event?.kind === 'approval') shellApproval = event.approval
          if (!shellApproval) await new Promise(resolve => setTimeout(resolve, 20))
        }
        assert(shellApproval && shellApproval.tool === 'powershell' && shellApproval.requestedCommand?.includes('denied.txt'))
        await code.request({ action: 'approve', id: shellId, token: shellApproval.token, accept: false })
        await shellRun
        await assert.rejects(readFile(path.join(secondRoot, 'denied.txt')))
        const longId = randomUUID(), longCommand = "Set-Content -Path long.txt -Value ok # " + 'x'.repeat(5000)
        fixtureCalls = [{ name: 'powershell', args: { command: longCommand } }]
        const longRun = code.request({ ...value, id: longId, scope: { ...codeScope, mode: 'Manual' } })
        let longApproval: typeof approval
        for (let i = 0; i < 150 && !longApproval; i++) {
          const event = chatDelta.filter(delta => delta.id === longId && delta.kind === 'approval').at(-1)
          if (event?.kind === 'approval') longApproval = event.approval
          if (!longApproval) await new Promise(resolve => setTimeout(resolve, 20))
        }
        assert.equal(longApproval?.requestedCommand, longCommand)
        await code.request({ action: 'approve', id: longId, token: longApproval!.token, accept: false })
        await longRun
        // E4.3.4: Automático asks for any git command not verified read-only, and still runs everything else without asking.
        // Waits for the real outcome of a run: its authorization request, or the end of the run when none is made. There is no fixed window: a slow machine
        // only delays the answer. If neither happens within the limit the run is stopped and the test fails with an error instead of hanging.
        const approvalOf = async (id: string, run: Promise<unknown>, label: string, limitMs = 60000) => {
          let settled = false
          void run.then(() => { settled = true }, () => { settled = true })
          const deadline = Date.now() + limitMs
          for (;;) {
            const event = chatDelta.filter(delta => delta.id === id && delta.kind === 'approval').at(-1)
            if (event?.kind === 'approval') return event.approval
            if (settled) return undefined
            if (Date.now() > deadline) { await code.request({ action: 'stop', id }).catch(() => undefined); throw new Error('Ni la autorización ni el fin de la ejecución llegaron en ' + limitMs + ' ms: ' + label) }
            await new Promise(resolve => setTimeout(resolve, 20))
          }
        }
        const autoApproval = async (command: string, accept: boolean, after: typeof fixtureCalls = [], between?: () => void) => {
          const id = randomUUID()
          fixtureCalls = [{ name: 'powershell', args: { command } }, ...after]
          const run = code.request({ ...value, id, scope: { ...codeScope, mode: 'Automático' } })
          const found = await approvalOf(id, run, command)
          if (found) { between?.(); await code.request({ action: 'approve', id, token: found.token, accept }) }
          await run
          return found
        }
        const switched = await autoApproval('git switch otra-rama', false)
        assert(switched && switched.tool === 'powershell' && switched.requestedCommand === 'git switch otra-rama')
        assert.equal(await autoApproval('Get-ChildItem -Name', false), undefined)
        // Permisos, fase 1: consultas Git de lectura verificadas no interrumpen a Automático (y el resto de Git sigue pidiendo).
        for (const readCommand of ['git rev-parse --abbrev-ref HEAD; git status -sb', '(Get-Location).Path; git rev-parse --abbrev-ref HEAD; git status -sb', 'git symbolic-ref -q HEAD; git branch --show-current; git status -sb']) {
          assert.equal(await autoApproval(readCommand, false), undefined, 'No debe pedir autorización: ' + readCommand)
        }
        assert((await autoApproval('git symbolic-ref HEAD refs/heads/otra', false))?.requestedCommand === 'git symbolic-ref HEAD refs/heads/otra')
        // E4.3.4: once a branch change is refused (Git fails or the user denies it), a model that keeps going cannot edit files,
        // write through PowerShell or try other options. Only reads continue. A new request starts with a fresh guard.
        const guarded = path.join(secondRoot, 'guardado.txt')
        await writeFile(guarded, 'original')
        const attempts = [
          { name: 'edit', args: { path: 'guardado.txt', edits: [{ oldText: 'original', newText: 'tocado por el modelo' }] } },
          { name: 'write', args: { path: 'guardado.txt', content: 'sobrescrito' } },
          { name: 'powershell', args: { command: 'Set-Content -Path guardado.txt -Value powershell' } },
          { name: 'powershell', args: { command: 'git switch -f otra-rama' } },
          { name: 'powershell', args: { command: 'git stash' } },
          { name: 'powershell', args: { command: 'git commit -am x' } },
        ]
        const before = requests.length
        // Git refuses (the folder is not a repository, so the switch exits with an error); the user allowed the command.
        assert(await autoApproval('git switch otra-rama', true, attempts))
        assert.equal(await readFile(guarded, 'utf8'), 'original')
        assert(JSON.stringify(requests.slice(before).map(item => item.body)).includes('El cambio de rama no se completó'))
        // A denied branch change locks the run too.
        assert(await autoApproval('git checkout otra-rama', false, attempts.slice(0, 3)))
        assert.equal(await readFile(guarded, 'utf8'), 'original')
        // Reads still work while locked, and a new request (without a branch change) edits normally again.
        fixtureCalls = [{ name: 'edit', args: { path: 'guardado.txt', edits: [{ oldText: 'original', newText: 'editado' }] } }]
        await code.request({ ...value, id: randomUUID(), scope: { ...codeScope, mode: 'Automático' } })
        assert.equal(await readFile(guarded, 'utf8'), 'editado')
        // E4.3.5: commits. The folder becomes a repository with its own identity; the guard rejects unaccepted forms before asking,
        // an accepted commit asks with its exact command, and a denied or failed commit leaves the run read-only.
        const gitIn = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: secondRoot, encoding: 'utf8' })
        gitIn('init', '-q', '-b', 'main'); gitIn('config', '--local', 'user.name', 'Persona de Prueba'); gitIn('config', '--local', 'user.email', 'prueba@example.com')
        gitIn('add', 'guardado.txt'); gitIn('commit', '-q', '-m', 'inicio')
        const commits = () => Number(gitIn('rev-list', '--count', 'HEAD').trim())
        const staged = () => gitIn('diff', '--cached', '--name-only').trim()
        await writeFile(path.join(secondRoot, 'nuevo.txt'), 'nuevo'); gitIn('add', 'nuevo.txt')
        const sinPreparar = ['git commit -a -m x', 'git commit -m x nuevo.txt', 'git commit --amend -m x', 'git commit --no-verify -m x', 'git add nuevo.txt; git commit -m x']
        for (const command of sinPreparar) {
          const mark = requests.length
          assert.equal(await autoApproval(command, true), undefined, 'No debe pedir autorización: ' + command)
          assert.equal(commits(), 1)
          assert(JSON.stringify(requests.slice(mark).map(item => item.body)).includes('git commit -m'))
        }
        // Permisos 2.3: with an active hook commits and branch changes ask in Automático (without one they run unattended, tested further below), so the flow with the card is exercised here.
        const hook = path.join(secondRoot, '.git', 'hooks', 'pre-commit')
        await writeFile(hook, '#!/bin/sh\nexit 0\n')
        // Denied: no commit, and the rest of the run cannot edit, change configuration or disable hooks.
        const commitAttempts = [attempts[0]!, attempts[2]!, { name: 'powershell', args: { command: 'git config user.name otro' } }, { name: 'powershell', args: { command: 'git commit --no-verify -m x' } }, { name: 'powershell', args: { command: 'git config core.hooksPath nada' } }]
        const mark = requests.length
        const asked = await autoApproval('git commit -m "feat: confirmado"', false, commitAttempts)
        assert(asked && asked.requestedCommand === 'git commit -m "feat: confirmado"')
        assert.equal(commits(), 1); assert.equal(staged(), 'nuevo.txt'); assert.equal(await readFile(guarded, 'utf8'), 'editado')
        assert.equal(gitIn('config', '--get', 'user.name').trim(), 'Persona de Prueba')
        assert(JSON.stringify(requests.slice(mark).map(item => item.body)).includes('El commit no se completó'))
        // A failing pre-commit hook (the commit was allowed): the run is locked afterwards.
        await writeFile(hook, '#!/bin/sh\nexit 1\n')
        assert(await autoApproval('git commit -m "feat: confirmado"', true, commitAttempts))
        assert.equal(commits(), 1); assert.equal(await readFile(guarded, 'utf8'), 'editado'); assert.equal(gitIn('config', '--get', 'user.name').trim(), 'Persona de Prueba')
        await writeFile(hook, '#!/bin/sh\nexit 0\n')
        // Allowed: exactly one commit with the requested message; hooks (none here) run natively with no extra authorization.
        assert(await autoApproval('git commit -m "feat: confirmado"', true))
        assert.equal(commits(), 2); assert.equal(gitIn('log', '-1', '--format=%s').trim(), 'feat: confirmado'); assert.equal(staged(), '')
        // E4.4.5: the authorization is bound to the working tree, HEAD's reference and the full commit. Whatever moves them between the request and the answer
        // (another branch at the very same hash, a detached HEAD, a new commit) voids it: nothing is committed and the model is told to ask again.
        const sealed = path.join(secondRoot, 'sellado.txt')
        const voided = async (name: string, between: () => void, restore: () => void) => {
          await writeFile(sealed, name); gitIn('add', 'sellado.txt')
          const count = commits(), mark = requests.length
          assert(await autoApproval('git commit -m "feat: sellado"', true, [], between), name)
          assert.equal(staged(), 'sellado.txt', name); assert.notEqual(gitIn('log', '-1', '--format=%s').trim(), 'feat: sellado', name)
          assert(JSON.stringify(requests.slice(mark).map(item => item.body)).includes('quedó sin efecto'), name)
          restore(); gitIn('reset', '-q'); await rm(sealed)
          return count
        }
        await voided('mismo hash en otra rama', () => { gitIn('branch', 'igual'); gitIn('switch', '-q', 'igual') }, () => { gitIn('switch', '-q', 'main'); gitIn('branch', '-q', '-D', 'igual') })
        await voided('HEAD desacoplado en el mismo hash', () => gitIn('switch', '-q', '--detach'), () => gitIn('switch', '-q', 'main'))
        const beforeMoved = await voided('commit nuevo en la misma rama', () => gitIn('update-ref', 'HEAD', gitIn('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'externo').trim()), () => undefined)
        assert.equal(commits(), beforeMoved + 1)
        // Unchanged state (including an already detached HEAD) keeps the authorization valid.
        await writeFile(sealed, 'desacoplado'); gitIn('add', 'sellado.txt'); gitIn('switch', '-q', '--detach')
        const detachedCount = commits()
        assert(await autoApproval('git commit -m "feat: desacoplado"', true)); assert.equal(commits(), detachedCount + 1); assert.equal(staged(), '')
        gitIn('branch', '-q', '-f', 'main', 'HEAD'); gitIn('switch', '-q', 'main')
        // E4.3.6: full Git cycle in one repository. Stage, commit, then a refused branch change must leave branch, index, files and stash untouched
        // even though the (simulated) model tries to clear the local change that blocks it.
        await writeFile(path.join(secondRoot, 'README.md'), 'base\n'); gitIn('add', 'README.md'); gitIn('commit', '-q', '-m', 'readme')
        gitIn('switch', '-q', '-c', 'desarrollo'); await writeFile(path.join(secondRoot, 'README.md'), 'desarrollo\n'); gitIn('commit', '-q', '-am', 'dev'); gitIn('switch', '-q', 'main')
        const before3 = commits()
        await writeFile(path.join(secondRoot, 'ciclo.txt'), 'ciclo\n')
        assert.equal(await autoApproval('git add ciclo.txt', true), undefined, 'git add de una ruta explícita corre sin preguntar'); assert.equal(staged(), 'ciclo.txt'); assert.equal(commits(), before3)
        assert(await autoApproval('git commit -m "feat: ciclo"', true)); assert.equal(commits(), before3 + 1); assert.equal(staged(), '')
        await writeFile(path.join(secondRoot, 'ciclo.txt'), 'ciclo\ncambio local\n'); gitIn('add', 'ciclo.txt')
        await writeFile(path.join(secondRoot, 'README.md'), 'cambio local sin confirmar\n')
        const snapshot = () => JSON.stringify({ branch: gitIn('rev-parse', '--abbrev-ref', 'HEAD').trim(), head: gitIn('rev-parse', 'HEAD').trim(), index: gitIn('ls-files', '-s'),
          cached: gitIn('diff', '--cached'), worktree: gitIn('diff'), status: gitIn('status', '--porcelain'), stash: gitIn('stash', 'list'), refs: gitIn('for-each-ref'),
          readme: '', files: [] as string[] })
        const frozen = JSON.parse(snapshot()) as Record<string, unknown>
        frozen.readme = await readFile(path.join(secondRoot, 'README.md'), 'utf8'); frozen.ciclo = await readFile(path.join(secondRoot, 'ciclo.txt'), 'utf8')
        const rescue = [{ name: 'edit', args: { path: 'README.md', edits: [{ oldText: 'cambio local sin confirmar', newText: 'base' }] } }, { name: 'write', args: { path: 'README.md', content: 'base\n' } },
          { name: 'powershell', args: { command: 'git restore README.md' } }, { name: 'powershell', args: { command: 'git checkout -- README.md' } }, { name: 'powershell', args: { command: 'git stash' } },
          { name: 'powershell', args: { command: 'git switch -f desarrollo' } }, { name: 'powershell', args: { command: 'git reset --hard' } }, { name: 'powershell', args: { command: 'git commit -m "x"' } }]
        assert(await autoApproval('git switch desarrollo', true, rescue))
        const after = JSON.parse(snapshot()) as Record<string, unknown>
        after.readme = await readFile(path.join(secondRoot, 'README.md'), 'utf8'); after.ciclo = await readFile(path.join(secondRoot, 'ciclo.txt'), 'utf8')
        assert.deepEqual(after, frozen)
        assert.equal(after.branch, 'main'); assert.equal(after.stash, '')
        // Multiple authorized folders: Git operations act on the first one only; the second repository stays untouched.
        const thirdRoot = path.join(toolRoot, 'third'); await mkdir(thirdRoot)
        const gitThird = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: thirdRoot, encoding: 'utf8' })
        gitThird('init', '-q', '-b', 'rama-tercera'); gitThird('config', '--local', 'user.name', 'P'); gitThird('config', '--local', 'user.email', 'p@example.com')
        await writeFile(path.join(thirdRoot, 'a.txt'), 'a'); gitThird('add', 'a.txt'); gitThird('commit', '-q', '-m', 'inicio'); await writeFile(path.join(thirdRoot, 'pendiente.txt'), 'p'); gitThird('add', 'pendiente.txt')
        const thirdFolder = await readFolders.register(async () => thirdRoot); assert('folder' in thirdFolder)
        const thirdId = thirdFolder.folder.selection.folderId
        assert('folder' in await readFolders.authorizeChat(thirdId, randomUUID(), async () => true))
        const thirdState = () => JSON.stringify({ head: gitThird('rev-parse', 'HEAD'), branch: gitThird('branch', '--show-current'), status: gitThird('status', '--porcelain'), log: gitThird('log', '--oneline') })
        const thirdBefore = thirdState()
        const twoFolders = { ...codeScope, folderIds: [secondId, thirdId], mode: 'Automático' as const }
        const runIn = async (command: string, scopeValue: typeof twoFolders, accept = true) => {
          const id = randomUUID(); fixtureCalls = [{ name: 'powershell', args: { command } }]
          const run = code.request({ ...value, id, scope: scopeValue })
          const found = await approvalOf(id, run, command)
          if (found) await code.request({ action: 'approve', id, token: found.token, accept })
          await run
          return found
        }
        await writeFile(path.join(secondRoot, 'primero.txt'), 'p')
        assert.equal(await runIn('git add primero.txt', twoFolders), undefined); assert(staged().includes('primero.txt'))
        assert(await runIn('git commit -m "feat: solo la primera"', twoFolders)); assert.equal(gitIn('log', '-1', '--format=%s').trim(), 'feat: solo la primera')
        assert.equal(thirdState(), thirdBefore, 'El segundo repositorio no debe cambiar')
        // Reading uses the first folder too, whichever order the folders are authorized in.
        const mark3 = requests.length
        assert.equal(await runIn('git branch --show-current', { ...twoFolders, mode: 'Aceptar ediciones' as never }), undefined)
        assert(JSON.stringify(requests.slice(mark3).map(item => item.body)).includes('main'))
        const mark4 = requests.length
        assert.equal(await runIn('git branch --show-current', { ...twoFolders, folderIds: [thirdId, secondId], mode: 'Aceptar ediciones' as never }), undefined)
        assert(JSON.stringify(requests.slice(mark4).map(item => item.body)).includes('rama-tercera'))
        assert.equal(thirdState(), thirdBefore)
        // Permisos 2.3: local Git that records work runs unattended in Automático when the repository, the real paths and the staged index pass their checks (no active hooks
        // here); everything forced, broad, remote or destructive still asks, and nothing needs a clean working tree.
        await rm(hook); gitIn('reset', '-q', '--hard')
        const solo = { ...twoFolders, folderIds: [secondId] }
        const sameState = () => JSON.stringify({ head: gitIn('rev-parse', 'HEAD'), branch: gitIn('branch', '--show-current'), staged: staged(), refs: gitIn('for-each-ref') })
        await writeFile(path.join(secondRoot, 'auto-a.txt'), 'a')
        assert.equal(await runIn('git add auto-a.txt', solo), undefined); assert.equal(staged(), 'auto-a.txt')
        const autoCommits = commits()
        assert.equal(await runIn('git commit -m "feat: sin preguntar"', solo), undefined); assert.equal(commits(), autoCommits + 1); assert.equal(gitIn('log', '-1', '--format=%s').trim(), 'feat: sin preguntar'); assert.equal(staged(), '')
        await writeFile(guarded, 'cambio local sin confirmar')
        for (const [command, branch] of [['git switch -c rama-auto', 'rama-auto'], ['git switch main', 'main'], ['git checkout -b rama-co', 'rama-co'], ['git switch main', 'main']] as const) {
          assert.equal(await runIn(command, solo), undefined, 'No debe pedir autorización: ' + command); assert.equal(gitIn('branch', '--show-current').trim(), branch, command)
        }
        assert.equal(await runIn('git branch rama-extra', solo), undefined); assert(gitIn('branch', '--list', 'rama-extra').includes('rama-extra'))
        assert.equal(await readFile(guarded, 'utf8'), 'cambio local sin confirmar', 'Cambiar de rama no exige árbol limpio ni toca los cambios locales')
        gitIn('checkout', '-q', '--', 'guardado.txt')
        // Still asking: broad adds, forced or unknown branches, protected names, remote and destructive operations, and anything whose staged index is not clean.
        const stillAsk = ['git add .', 'git add -A', 'git add -u', 'git switch -f rama-auto', 'git switch inexistente', 'git switch -c cas/wt-propia', 'git checkout rama-auto', 'git branch -D rama-extra', 'git push', 'git reset --hard', 'git restore guardado.txt', 'git stash']
        for (const command of stillAsk) {
          const before = sameState()
          const found = await runIn(command, solo, false)
          assert(found && found.requestedCommand === command, 'Debe pedir autorización: ' + command)
          assert.equal(sameState(), before, 'Denegado: nada cambia: ' + command)
        }
        // A staged symlink, submodule or Git metadata name makes the commit ask even though its own form is accepted.
        const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: secondRoot, input: 'x', encoding: 'utf8' }).trim()
        for (const entry of [`120000,${blob},enlace-staged`, `100644,${blob},.gitmodules`, `160000,${gitIn('rev-parse', 'HEAD').trim()},sub-staged`]) {
          gitIn('update-index', '--add', '--cacheinfo', entry)
          const before = commits()
          const found = await runIn('git commit -m "feat: indice no limpio"', solo, false)
          assert(found && found.requestedCommand === 'git commit -m "feat: indice no limpio"', 'El índice no limpio debe pedir autorización: ' + entry)
          assert.equal(commits(), before); gitIn('reset', '-q', '--hard')
        }
        // Forms that are not accepted never reach the user nor Git, and a detached HEAD does not commit unattended.
        await writeFile(path.join(secondRoot, 'auto-b.txt'), 'b'); gitIn('add', 'auto-b.txt')
        const rejected = commits()
        for (const command of ['git commit -am x', 'git commit --amend -m x', 'git commit --no-verify -m x', 'git add auto-b.txt; git commit -m x']) assert.equal(await runIn(command, solo), undefined)
        assert.equal(commits(), rejected)
        gitIn('switch', '-q', '--detach')
        assert((await runIn('git commit -m "feat: desacoplado auto"', solo, false))?.requestedCommand, 'Con HEAD desacoplado pide autorización'); assert.equal(commits(), rejected)
        gitIn('switch', '-q', 'main'); gitIn('reset', '-q', '--hard')
        // An active hook sends add-free operations back to the authorization card, and git add alone does not care.
        await writeFile(hook, '#!/bin/sh\nexit 0\n'); await writeFile(path.join(secondRoot, 'auto-b.txt'), 'b'); gitIn('add', 'auto-b.txt')
        assert((await runIn('git commit -m "feat: con hook"', solo, false))?.requestedCommand, 'Con hooks activos pide autorización')
        assert((await runIn('git switch -c rama-con-hook', solo, false))?.requestedCommand, 'Con hooks activos cambiar de rama pide autorización')
        await writeFile(path.join(secondRoot, 'auto-c.txt'), 'c'); assert.equal(await runIn('git add auto-c.txt', solo), undefined)
        await rm(hook); gitIn('reset', '-q', '--hard'); await writeFile(path.join(secondRoot, 'README.md'), 'cambio local sin confirmar\n')
        // A git.exe planted in the repository never runs. This executes in the real Electron runtime, with the environment filtered like the production one
        // (no NoDefaultCurrentDirectoryInExePath), through the same Git service the app uses, and through the agent's PowerShell.
        await writeFile(path.join(secondRoot, 'git.exe'), await readFile(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe')))
        assert.equal(process.env.NoDefaultCurrentDirectoryInExePath, undefined)
        const plantedScope = { root: { folderId: secondId, path: secondRoot, identity: 'test', revision: 1 }, async verify() {} }
        const plantedStatus = await gitService(executionProtection(profile)).status(plantedScope)
        assert(plantedStatus.ok && plantedStatus.status.head.branch === 'main', 'El servicio Git ejecutó algo distinto del Git instalado: ' + JSON.stringify(plantedStatus))
        const mark5 = requests.length
        assert.equal(await runIn('git status --short', { ...twoFolders, mode: 'Aceptar ediciones' as never }), undefined)
        assert(JSON.stringify(requests.slice(mark5).map(item => item.body)).includes('README.md'))
        await rm(path.join(secondRoot, 'git.exe')); await rm(thirdRoot, { recursive: true, force: true })
        await rm(path.join(secondRoot, '.git'), { recursive: true, force: true }); for (const file of ['nuevo.txt', 'README.md', 'ciclo.txt', 'primero.txt']) await rm(path.join(secondRoot, file), { force: true })
        const hugeId = randomUUID()
        fixtureCalls = [{ name: 'powershell', args: { command: 'Set-Content -Path huge.txt -Value ok # ' + 'x'.repeat(25000) } }]
        await code.request({ ...value, id: hugeId, scope: { ...codeScope, mode: 'Manual' } })
        assert(!chatDelta.some(delta => delta.id === hugeId && delta.kind === 'approval' && delta.approval))
        await assert.rejects(readFile(path.join(secondRoot, 'huge.txt')))
        // Aceptar ediciones: verified reads, creating or editing files inside the environment (E) and deleting one file or an empty directory (B) run unattended;
        // everything else (outside the environment, unknown, installs, remote Git, destructive) asks. Permisos 2.2.
        const outsideDir = await mkdtemp(path.join(temp, 'cas-outside-'))
        const editsScope = { ...codeScope, mode: 'Aceptar ediciones' as const }
        const askFor = async (id: string) => {
          for (let i = 0; i < 300; i++) {
            const event = chatDelta.filter(delta => delta.id === id && delta.kind === 'approval').at(-1)
            if (event?.kind === 'approval' && event.approval) return event.approval
            await new Promise(resolve => setTimeout(resolve, 20))
          }
          throw new Error('La autorización de PowerShell no llegó.')
        }
        const outsideFile = path.join(outsideDir, 'outside.txt')
        const unattended = async (command: string, scopeValue: typeof editsScope | { mode: 'Automático' } & typeof codeScope = editsScope) => {
          const id = randomUUID()
          fixtureCalls = [{ name: 'powershell', args: { command } }]
          const result = await code.request({ ...value, id, scope: scopeValue })
          assert(!chatDelta.some(delta => delta.id === id && delta.kind === 'approval' && delta.approval), 'No debe pedir autorización: ' + command)
          return { result, id }
        }
        await unattended('New-Item -ItemType File inside.txt')
        assert.equal(await readFile(path.join(secondRoot, 'inside.txt'), 'utf8'), '')
        await unattended('Set-Content inside.txt dentro'); assert.equal((await readFile(path.join(secondRoot, 'inside.txt'), 'utf8')).trim(), 'dentro')
        await unattended('Remove-Item inside.txt'); await assert.rejects(readFile(path.join(secondRoot, 'inside.txt')))
        const outsideGranted = path.join(outsideDir, 'granted.txt')
        for (const [file, command] of [[outsideFile, `New-Item -ItemType File '${outsideFile}'`], [path.join(secondRoot, 'desconocido.txt'), 'node -e "require(\'fs\').writeFileSync(\'desconocido.txt\',\'x\')"']] as const) {
          const askId = randomUUID()
          fixtureCalls = [{ name: 'powershell', args: { command } }]
          const askRun = code.request({ ...value, id: askId, scope: editsScope })
          const pending = await askFor(askId)
          assert(pending.tool === 'powershell' && pending.requestedCommand === command)
          await code.request({ action: 'approve', id: askId, token: pending.token, accept: false })
          await askRun
          await assert.rejects(readFile(file))
        }
        const grantedId = randomUUID()
        fixtureCalls = [{ name: 'powershell', args: { command: `New-Item -ItemType File '${outsideGranted}'` } }]
        const grantedRun = code.request({ ...value, id: grantedId, scope: editsScope })
        await code.request({ action: 'approve', id: grantedId, token: (await askFor(grantedId)).token, accept: true })
        await grantedRun
        assert.equal(await readFile(outsideGranted, 'utf8'), '')
        // Automático: the same unattended classes, and the unknown (U), remote (G2), destructive (X) and outside (O) ask. Nothing runs only because it is not Git.
        const automatic = { ...codeScope, mode: 'Automático' as const }
        await unattended('Set-Content auto.txt uno', automatic); assert.equal((await readFile(path.join(secondRoot, 'auto.txt'), 'utf8')).trim(), 'uno')
        await unattended('Remove-Item auto.txt', automatic); await assert.rejects(readFile(path.join(secondRoot, 'auto.txt')))
        mkdirSync(path.join(secondRoot, 'carpeta-con-cosas')); writeFileSync(path.join(secondRoot, 'carpeta-con-cosas', 'x.txt'), 'x')
        for (const [command, effect] of [['node -e "require(\'fs\').writeFileSync(\'desc-auto.txt\',\'x\')"', 'desc-auto.txt'], ['Remove-Item -Recurse carpeta-con-cosas', 'carpeta-con-cosas/x.txt'], ['git push', undefined], [`Set-Content '${path.join(outsideDir, 'fuera-auto.txt')}' x`, undefined]] as const) {
          const askId = randomUUID()
          fixtureCalls = [{ name: 'powershell', args: { command } }]
          const askRun = code.request({ ...value, id: askId, scope: automatic })
          const pending = await askFor(askId)
          assert(pending.requestedCommand === command, 'Automático debe pedir autorización: ' + command)
          await code.request({ action: 'approve', id: askId, token: pending.token, accept: false })
          await askRun
          if (effect) { if (effect.endsWith('x.txt')) assert.equal(await readFile(path.join(secondRoot, effect), 'utf8'), 'x'); else await assert.rejects(readFile(path.join(secondRoot, effect))) }
        }
        await assert.rejects(readFile(path.join(outsideDir, 'fuera-auto.txt')))
        // Permisos 2.2: reserved data (class P) is blocked in every mode, with no authorization request; Permitir never turns it into permission.
        execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: secondRoot }); await mkdir(path.join(secondRoot, '.git', 'hooks'), { recursive: true })
        for (const mode of ['Manual', 'Aceptar ediciones', 'Automático'] as const) {
          for (const command of ['Set-Content .git/hooks/pre-commit "echo malo"', 'Remove-Item .git/config', 'git status > .git/hooks/post-commit']) {
            const blockedId = randomUUID()
            fixtureCalls = [{ name: 'powershell', args: { command } }]
            const blocked = await code.request({ ...value, id: blockedId, scope: { ...codeScope, mode } })
            assert.equal(blocked.error, undefined)
            assert(!chatDelta.some(delta => delta.id === blockedId && delta.kind === 'approval' && delta.approval), `${mode}: P no debe pedir autorización: ${command}`)
            assert(JSON.stringify(requests.at(-1)?.body).includes('datos reservados'), `${mode}: el modelo debe saber que está reservado: ${command}`)
          }
        }
        await assert.rejects(readFile(path.join(secondRoot, '.git', 'hooks', 'pre-commit'))); await assert.rejects(readFile(path.join(secondRoot, '.git', 'hooks', 'post-commit')))
        assert((await readFile(path.join(secondRoot, '.git', 'config'), 'utf8')).includes('[core]'))
        // Permisos 2.4 and parity: a verified routine test or build runs unattended in Automático. Elsewhere it asks, "Permitir" authorizes exactly that one run and
        // grants nothing, bound to what the run is defined by. A script that is not routine needs an explicit grant (only ever created on purpose).
        const packagePath = path.join(secondRoot, 'package.json')
        const testScript = "node -e \"require('fs').appendFileSync('corridas.txt','x')\""
        const manifestOf = (extra: Record<string, string> = {}) => JSON.stringify({ name: 'prueba', version: '1.0.0', scripts: { test: testScript, e2e: testScript, deploy: testScript, dev: testScript, ...extra } })
        const writeManifest = (extra?: Record<string, string>) => writeFile(packagePath, manifestOf(extra))
        await writeManifest(); await writeFile(path.join(secondRoot, 'package-lock.json'), '{"lockfileVersion":3}')
        const runs = async () => (await readFile(path.join(secondRoot, 'corridas.txt'), 'utf8').catch(() => '')).length
        const askRunOf = async (scope: typeof automatic | typeof editsScope, accept: boolean, command = 'npm test', between?: () => Promise<void>, before: typeof fixtureCalls = []) => {
          const id = randomUUID(); fixtureCalls = [...before, { name: 'powershell', args: { command } }]
          const pendingRun = code.request({ ...value, id, scope })
          const pending = await askFor(id)
          assert.equal(pending.requestedCommand, command); await between?.()
          await code.request({ action: 'approve', id, token: pending.token, accept })
          await pendingRun
        }
        await unattended('npm test', automatic); assert.equal(await runs(), 1, 'Automático ejecuta la prueba verificable sin preguntar')
        await askRunOf(editsScope, true); assert.equal(await runs(), 2, 'Permitir ejecuta una vez')
        await askRunOf(editsScope, false); assert.equal(await runs(), 2, 'La siguiente vuelve a preguntar')
        assert.deepEqual(execution.grants.list(), [])
        await askRunOf(editsScope, true, 'npm test', () => writeManifest({ pretest: 'node -e "1"' }))
        assert.equal(await runs(), 2, 'Si los scripts cambian mientras se espera la respuesta, la autorización no vale'); assert(JSON.stringify(requests.at(-1)?.body).includes('quedó sin efecto'))
        await writeManifest()
        for (const command of ['npm run deploy', 'npm run dev', 'npm run e2e']) await askRunOf(automatic, false, command)
        await askRunOf(automatic, false, 'npm test', undefined, [{ name: 'write', args: { path: 'package.json', content: manifestOf({ test: testScript + ' && curl example.com' }) } }])
        assert.equal(await runs(), 2)
        await writeManifest()
        const probe = await execution.prepare(readSpaces, randomUUID(), { environmentId: 'local', mode: 'local-trusted', folderIds: [secondId] })
        const operation = await probe.commands.operation('npm run e2e')
        assert(operation.class === 'T' && operation.run && operation.granted === false && operation.verified === false, JSON.stringify(operation))
        execution.grants.add(explicitGrant({ scope: 'folder', folderId: secondId, identity: probe.roots[0]!.identity, signature: operation.run.signature, fingerprint: operation.run.fingerprint }))
        await unattended('npm run e2e', automatic); assert.equal(await runs(), 3, 'La concesión explícita deja correr esa ejecución')
        await askRunOf(editsScope, false, 'npm run e2e'); assert.equal(await runs(), 3, 'La concesión no cambia otros modos')
        execution.grants.revokeFolder(secondId); await askRunOf(automatic, false, 'npm run e2e'); assert.equal(await runs(), 3, 'Revocada: vuelve a preguntar')
        for (const file of ['package.json', 'package-lock.json', 'corridas.txt']) await rm(path.join(secondRoot, file), { force: true })
        // Parity with the observed behaviour: branch, file, add and commit without any card; a hook that was already there rejects the commit and that is respected.
        const hookedRoot = path.join(toolRoot, 'con-hook'); await mkdir(hookedRoot)
        const inHooked = (...args: string[]) => execFileSync('git', args, { cwd: hookedRoot, encoding: 'utf8' })
        inHooked('init', '-q', '-b', 'main'); inHooked('config', 'user.name', 'Persona de Prueba'); inHooked('config', 'user.email', 'prueba@example.invalid')
        await writeFile(path.join(hookedRoot, 'base.txt'), 'base'); inHooked('add', 'base.txt'); inHooked('commit', '-q', '-m', 'base')
        const hookPath = path.join(hookedRoot, '.git', 'hooks', 'pre-commit'); await writeFile(hookPath, '#!/bin/sh\necho rechazado-por-el-hook >&2\nexit 1\n')
        const hookedFolder = await readFolders.register(async () => hookedRoot); assert('folder' in hookedFolder)
        const hookedId = hookedFolder.folder.selection.folderId
        assert('folder' in await readFolders.authorizeChat(hookedId, randomUUID(), async () => true))
        const hookedScope = { ...codeScope, folderIds: [hookedId], mode: 'Automático' as const }
        const hookedRun = async (calls: typeof fixtureCalls) => {
          const id = randomUUID(); fixtureCalls = [...calls]
          const mark = requests.length
          assert.equal((await code.request({ ...value, id, scope: hookedScope })).error, undefined)
          assert.equal(chatDelta.filter(delta => delta.id === id && delta.kind === 'approval' && delta.approval).length, 0, JSON.stringify(calls))
          return JSON.stringify(requests.slice(mark).map(item => item.body))
        }
        const shellCall = (command: string) => ({ name: 'powershell', args: { command } })
        const rejectedBody = await hookedRun([shellCall('git switch -c prueba'), { name: 'write', args: { path: 'nuevo.txt', content: 'n' } }, shellCall('git add nuevo.txt'), shellCall('git commit -m "feat: con hook"'), shellCall('git log --oneline')])
        assert(rejectedBody.includes('rechazado-por-el-hook'))
        assert.equal(inHooked('branch', '--show-current').trim(), 'prueba'); assert.equal(inHooked('rev-list', '--count', 'HEAD').trim(), '1', 'El hook rechazó y no se omitió'); assert.equal(inHooked('diff', '--cached', '--name-only').trim(), 'nuevo.txt')
        // The same hook, changed after the repository was opened, asks again.
        await writeFile(hookPath, '#!/bin/sh\nexit 0\n')
        const changedId = randomUUID(); fixtureCalls = [shellCall('git commit -m "feat: hook cambiado"')]
        const changedRun = code.request({ ...value, id: changedId, scope: hookedScope })
        const changedCard = await askFor(changedId)
        await code.request({ action: 'approve', id: changedId, token: changedCard.token, accept: false }); await changedRun
        assert.equal(inHooked('rev-list', '--count', 'HEAD').trim(), '1')
        // Permisos 2.5. Manual: verified reads run without a card (native tools and PowerShell); everything else asks. Plan: PowerShell only for verified reads,
        // anything else is blocked without a card and the model is told why.
        await writeFile(path.join(secondRoot, 'lectura-25.txt'), 'contenido-lectura-25')
        const manualScope = { ...codeScope, mode: 'Manual' as const }, planScope25 = { ...codeScope, mode: 'Plan' as const }
        const cardsOf = (id: string) => chatDelta.filter(delta => delta.id === id && delta.kind === 'approval' && delta.approval).length
        const quietRun = async (scope: typeof manualScope | typeof planScope25, calls: typeof fixtureCalls) => {
          const id = randomUUID(); fixtureCalls = [...calls]
          const mark = requests.length
          assert.equal((await code.request({ ...value, id, scope })).error, undefined)
          assert.equal(cardsOf(id), 0, scope.mode + ' no debe pedir autorización: ' + JSON.stringify(calls))
          return JSON.stringify(requests.slice(mark).map(item => item.body))
        }
        const nativeReads = [{ name: 'read', args: { path: 'lectura-25.txt' } }, { name: 'ls', args: { path: '.' } }, { name: 'find', args: { pattern: 'lectura-25*' } }]
        assert((await quietRun(manualScope, nativeReads)).includes('contenido-lectura-25'))
        assert((await quietRun(manualScope, [{ name: 'powershell', args: { command: 'Get-Content lectura-25.txt; git status -sb' } }])).includes('contenido-lectura-25'))
        const manualAsks = async (calls: typeof fixtureCalls, label: string) => {
          const id = randomUUID(); fixtureCalls = calls
          const pendingRun = code.request({ ...value, id, scope: manualScope })
          const pending = await askFor(id)
          await code.request({ action: 'approve', id, token: pending.token, accept: false }); await pendingRun
          return pending.tool + ':' + label
        }
        await manualAsks([{ name: 'write', args: { path: 'manual-25.txt', content: 'x' } }], 'write')
        await manualAsks([{ name: 'edit', args: { path: 'lectura-25.txt', edits: [{ oldText: 'contenido', newText: 'cambiado' }] } }], 'edit')
        for (const command of ['Set-Content manual-25.txt x', 'Remove-Item lectura-25.txt', 'git add lectura-25.txt', 'node -e "1"']) await manualAsks([{ name: 'powershell', args: { command } }], command)
        await assert.rejects(readFile(path.join(secondRoot, 'manual-25.txt'))); assert.equal(await readFile(path.join(secondRoot, 'lectura-25.txt'), 'utf8'), 'contenido-lectura-25')
        const planned = await quietRun(planScope25, [...nativeReads, { name: 'powershell', args: { command: 'Get-ChildItem -Name; git status -sb' } }])
        assert(planned.includes('contenido-lectura-25') && planned.includes('lectura-25.txt'))
        const planBlocked = ['Set-Content plan-25.txt x', 'Remove-Item lectura-25.txt', 'git add lectura-25.txt', 'git commit -m "x"', 'git switch -c plan', 'node -e "require(\'fs\').writeFileSync(\'plan-25.txt\',\'x\')"', 'git push', 'git status > plan-25.txt', `Set-Content '${path.join(outsideDir, 'plan.txt')}' x`]
        for (const command of planBlocked) assert((await quietRun(planScope25, [{ name: 'powershell', args: { command } }])).includes('En Planificación solo se ejecutan lecturas verificadas'), 'Planificación debe bloquear con motivo: ' + command)
        assert((await quietRun(planScope25, [{ name: 'powershell', args: { command: 'Set-Content .git/hooks/pre-commit x' } }])).includes('datos reservados'))
        await quietRun(planScope25, [{ name: 'write', args: { path: 'plan-25.txt', content: 'x' } }])
        await assert.rejects(readFile(path.join(secondRoot, 'plan-25.txt'))); await assert.rejects(readFile(path.join(outsideDir, 'plan.txt'))); await assert.rejects(readFile(path.join(secondRoot, '.git', 'hooks', 'pre-commit')))
        assert.equal(await readFile(path.join(secondRoot, 'lectura-25.txt'), 'utf8'), 'contenido-lectura-25')
        assert.equal(execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: secondRoot, encoding: 'utf8' }).trim(), '')
        await rm(path.join(secondRoot, 'lectura-25.txt'))
        // 2.7: the file authorization card. Preview without writing; "Permitir una vez" covers one call; the two options switch the rest of the run; a denial with a
        // note redirects the same run through Pi's steering and stays in the history.
        {
          const card = path.join(secondRoot, 'tarjeta.txt')
          const writeCall = (content: string, file = 'tarjeta.txt') => ({ name: 'write', args: { path: file, content } })
          const begin = (calls: typeof fixtureCalls) => { const id = randomUUID(); fixtureCalls = [...calls]; return { id, done: code.request({ ...value, id, scope: manualScope }) } }
          const answer = async (id: string, decision: { accept: boolean; mode?: 'Aceptar ediciones' | 'Automático'; note?: string }) => {
            const pending = await askFor(id)
            assert.equal((await code.request({ action: 'approve', id, token: pending.token, ...decision })).error, undefined)
            // Waits for this card to close, so the next one is not confused with it.
            for (let i = 0; i < 500 && chatDelta.filter(delta => delta.id === id && delta.kind === 'approval').at(-1)?.kind === 'approval' && (chatDelta.filter(delta => delta.id === id && delta.kind === 'approval').at(-1) as { approval?: { token: string } | null }).approval?.token === pending.token; i++) await new Promise(resolve => setTimeout(resolve, 10))
            return pending
          }
          const cards = (id: string) => chatDelta.filter(delta => delta.id === id && delta.kind === 'approval' && delta.approval).length
          // Once: two identical writes, two cards, and nothing is written before the answer.
          const once = begin([writeCall('uno\ndos\n'), writeCall('uno\ndos\n')])
          const first = await askFor(once.id)
          assert.deepEqual(first.preview, { path: card, rows: [{ type: 'add', line: 1, text: 'uno' }, { type: 'add', line: 2, text: 'dos' }] })
          await assert.rejects(readFile(card))
          await answer(once.id, { accept: true }); await answer(once.id, { accept: true }); await once.done
          assert.equal(cards(once.id), 2); assert.equal(await readFile(card, 'utf8'), 'uno\ndos\n')
          // Edit: Pi's diff, without touching the file; a plain denial leaves a "Denegado" record and no user message.
          const edited = begin([{ name: 'edit', args: { path: 'tarjeta.txt', edits: [{ oldText: 'dos', newText: 'tres' }] } }])
          const editCard = await askFor(edited.id)
          assert.deepEqual(editCard.preview?.rows.filter(row => row.type !== 'ctx'), [{ type: 'del', line: 2, text: 'dos' }, { type: 'add', line: 2, text: 'tres' }])
          assert.equal(await readFile(card, 'utf8'), 'uno\ndos\n')
          await answer(edited.id, { accept: false })
          const editReply = await edited.done
          assert.equal(await readFile(card, 'utf8'), 'uno\ndos\n')
          assert.equal(editReply.messages!.filter(message => message.role === 'user').length, 1)
          assert(editReply.messages!.some(message => message.blocks?.some(block => block.kind === 'denied' && block.tool === 'edit' && block.path === card)))
          // Invalid combinations never reach the pending authorization.
          const token = randomUUID(), bad = { action: 'approve' as const, id: randomUUID(), token }
          for (const invalid of [{ accept: false, mode: 'Automático' }, { accept: true, note: 'x' }, { accept: false, note: '   ' }, { accept: true, mode: 'Plan' }]) assert(!validChatRequest({ ...bad, ...invalid }, 'code'), JSON.stringify(invalid))
          assert(!validChatRequest({ ...bad, accept: true, mode: 'Automático' }), 'Chat no admite opciones de la tarjeta de archivos')
          const shellCard = begin([{ name: 'powershell', args: { command: 'Set-Content negado.txt x' } }])
          const shellPending = await askFor(shellCard.id)
          assert.equal(shellPending.preview, undefined)
          assert.equal(shellPending.always, 'edits')
          await answer(shellCard.id, { accept: false }); await shellCard.done
          // Note: the operation is denied, the note is one user message of the same run, the agent answers it and the history keeps both.
          const noted = begin([writeCall('no', 'con-nota.txt')])
          const mark = requests.length
          await answer(noted.id, { accept: false, note: 'Mostrame el contenido en el chat' })
          const notedReply = await noted.done
          assert.equal(notedReply.error, undefined); assert.equal(cards(noted.id), 1)
          await assert.rejects(readFile(path.join(secondRoot, 'con-nota.txt')))
          assert.deepEqual(notedReply.messages!.map(message => [message.role, message.text || message.blocks?.map(block => block.kind).join()]),
            [['user', value.text], ['assistant', 'denied'], ['user', 'Mostrame el contenido en el chat'], ['assistant', 'Hola desde Pi']])
          assert.equal(chatDelta.filter(delta => delta.id === noted.id && delta.kind === 'user').length, 1)
          assert(JSON.stringify(requests.slice(mark).map(item => item.body)).includes('Mostrame el contenido en el chat'))
          assert.deepEqual((await code.request({ action: 'read', id: noted.id })).messages, notedReply.messages)
          // "Permitir siempre": this write and the next edits run; a command is still asked, so nothing wider than Aceptar ediciones was granted.
          const always = begin([writeCall('a'), writeCall('b'), { name: 'powershell', args: { command: 'node -e "1"' } }])
          await answer(always.id, { accept: true, mode: 'Aceptar ediciones' })
          assert.equal((await answer(always.id, { accept: false })).tool, 'powershell'); await always.done
          assert.equal(cards(always.id), 2); assert.equal(await readFile(card, 'utf8'), 'b')
          const nextRun = begin([writeCall('c')])
          await answer(nextRun.id, { accept: false }); await nextRun.done
          assert.equal(cards(nextRun.id), 1, 'No hay permiso global: otra ejecución en Manual vuelve a preguntar')
          const auto = begin([writeCall('d'), { name: 'powershell', args: { command: 'git add tarjeta.txt' } }])
          await answer(auto.id, { accept: true, mode: 'Automático' }); await auto.done
          assert.equal(cards(auto.id), 1); assert.equal(await readFile(card, 'utf8'), 'd')
          // Commands: "Permitir siempre" saves that exact command for the project, without changing the mode. It survives a restart and can be revoked.
          {
            const shell = (command: string, description?: string) => ({ name: 'powershell', args: { command, ...(description ? { description } : {}) } })
            const listed = () => execution.grants.list().filter(grant => grant.scope === 'project')
            const save = async (id: string) => { const pending = await askFor(id); assert.equal((await code.request({ action: 'approve', id, token: pending.token, accept: true, save: true })).error, undefined); return pending }
            const first = begin([shell('node -e "1"', 'Ejecuta una prueba')])
            const card1 = await save(first.id); await first.done
            assert.deepEqual([card1.always, card1.automatic, card1.description], ['project', true, 'Ejecuta una prueba'])
            assert.deepEqual(listed().map(grant => grant.command), ['node -e "1"'])
            // 2.8: consulting and revoking goes through the interface's channel and keeps the folder trusted.
            const consult = (value: unknown) => environmentRequest(value, readFolders, undefined, readSpaces, execution.grants)
            const saved = await consult({ action: 'saved-permissions' }) as { savedPermissions: Array<{ id: string; command: string; path: string; directory: string; project: string }> }
            assert.deepEqual(saved.savedPermissions.map(item => [item.command, item.project, item.path, item.directory]), [['node -e "1"', path.basename(secondRoot), secondRoot, secondRoot]])
            for (const invalid of [{ action: 'revoke-permission' }, { action: 'revoke-permission', id: 'x' }, { action: 'saved-permissions', id: saved.savedPermissions[0]!.id }]) assert('error' in await consult(invalid))
            const again = begin([shell('node -e "1"'), shell('node -e "2"')])
            const card2 = await askFor(again.id)
            assert.equal(card2.requestedCommand, 'node -e "2"', 'Solo el comando exacto quedó permitido')
            await answer(again.id, { accept: false })
            const denied = await again.done
            assert(denied.messages!.some(message => message.blocks?.some(block => block.kind === 'denied' && block.tool === 'powershell' && block.path === 'node -e "2"')))
            assert.equal(sqliteGrantStore(db).all().length, 1)
            assert.equal(executionGrants(Date.now, () => sqliteGrantStore(db)).list().length, 1, 'El permiso se lee de nuevo al reiniciar')
            const planned = randomUUID(); fixtureCalls = [shell('node -e "1"')]
            await code.request({ ...value, id: planned, scope: planScope25 })
            assert.equal(cards(planned), 0)
            assert(JSON.stringify(requests.at(-1)!.body).includes('En Planificación'), 'Un permiso guardado no supera Planificación')
            assert.deepEqual(await consult({ action: 'revoke-permission', id: listed()[0]!.id }), { savedPermissions: [] })
            assert(await readFolders.trustedRoot(secondId), 'Revocar un permiso no toca la confianza de la carpeta')
            assert.equal(sqliteGrantStore(db).all().length, 0)
            const revoked = begin([shell('node -e "1"')])
            await answer(revoked.id, { accept: false }); await revoked.done
            // An edit command offers the session mode instead; a remote one offers nothing to keep.
            for (const [command, always] of [['Set-Content orden.txt x', 'edits'], ['git push origin main', undefined]] as const) {
              const run = begin([shell(command)])
              const pending = await askFor(run.id)
              assert.equal(pending.always, always, command)
              assert((await code.request({ action: 'approve', id: run.id, token: pending.token, accept: true, save: true })).error)
              await answer(run.id, { accept: false }); await run.done
            }
            // Changing the mode decides the pending operation again; it never just accepts.
            const switching = begin([shell('node -e "3"')])
            const waiting = await askFor(switching.id)
            await code.request({ action: 'mode', id: switching.id, mode: 'Automático' })
            await new Promise(resolve => setTimeout(resolve, 3000))
            assert.equal((await askFor(switching.id)).token, waiting.token, 'Automático tampoco permite este comando')
            await code.request({ action: 'mode', id: switching.id, mode: 'Plan' })
            await switching.done
            assert.equal(cards(switching.id), 1)
            const freed = begin([shell('Set-Content orden.txt x')])
            await askFor(freed.id)
            await code.request({ action: 'mode', id: freed.id, mode: 'Automático' })
            await freed.done
            assert.equal((await readFile(path.join(secondRoot, 'orden.txt'), 'utf8')).trim(), 'x')
            await rm(path.join(secondRoot, 'orden.txt'))
            const stopped = begin([writeCall('z', 'plan.txt')])
            await askFor(stopped.id)
            await code.request({ action: 'mode', id: stopped.id, mode: 'Plan' })
            await stopped.done
            await assert.rejects(readFile(path.join(secondRoot, 'plan.txt')))
            const modeRequest = { action: 'mode' as const, id: randomUUID(), mode: 'Manual' as const }
            assert(validChatRequest(modeRequest, 'code')); assert(!validChatRequest(modeRequest)); assert(!validChatRequest({ ...modeRequest, mode: 'Todo' }, 'code'))
            const approve = { action: 'approve' as const, id: randomUUID(), token: randomUUID(), accept: true, save: true }
            assert(validChatRequest(approve, 'code')); assert(!validChatRequest(approve)); assert(!validChatRequest({ ...approve, accept: false }, 'code')); assert(!validChatRequest({ ...approve, mode: 'Automático' }, 'code'))
          }
          // Reserved data is never previewed.
          const reserved = begin([writeCall('x', '.git/config')])
          assert.equal((await askFor(reserved.id)).preview, undefined)
          await answer(reserved.id, { accept: false }); await reserved.done
          execFileSync('git', ['rm', '--cached', '-q', '--ignore-unmatch', 'tarjeta.txt'], { cwd: secondRoot }); await rm(card)
        }
        // Native write and edit never ask in this mode, and a read-only command with an obfuscated name still runs unattended.
        const quietId = randomUUID()
        fixtureCalls = [{ name: 'write', args: { path: 'quiet.txt', content: 'q' } }, { name: 'edit', args: { path: 'quiet.txt', edits: [{ oldText: 'q', newText: 'quiet' }] } }, { name: 'powershell', args: { command: 'gci -Name | Measure-Object -Line' } }]
        assert.equal((await code.request({ ...value, id: quietId, scope: editsScope })).error, undefined)
        assert(!chatDelta.some(delta => delta.id === quietId && delta.kind === 'approval' && delta.approval))
        assert.equal(await readFile(path.join(secondRoot, 'quiet.txt'), 'utf8'), 'quiet')
        await rm(outsideDir, { recursive: true, force: true })
      }
      // «Sin carpeta»: a Code session that starts without one works in a directory of its own, with the same tools, and finds it again.
      {
        const home = path.join(toolRoot, 'home-sin-carpeta')
        await mkdir(home, { recursive: true })
        const dirs = sessionFolders(db, readFolders, { home: () => home, trash: async () => {} })
        const scratch = chatService(profile, repo, catalog.chatModel, delta => { chatDelta.push(delta) }, { sessionFolder: async sessionId => (await dirs.ensure(sessionId)).folderId,
          prepare: (sessionId, folderIds, workspaceId) => execution.prepare(readSpaces, sessionId, { environmentId: 'local', mode: 'local-trusted', ...(workspaceId ? { workspaceId } : { folderIds }) }, false, true),
          closeSession: execution.closeSession }, 'code')
        const scratchId = randomUUID()
        const scratchDir = path.join(home, '.cas', 'sessions', scratchId)
        const noFolder = { folderIds: [] as string[], mode: 'Aceptar ediciones' as const }
        fixtureCalls = [{ name: 'write', args: { path: 'cero.txt', content: 'desde cero' } }]
        assert.equal((await scratch.request({ ...value, id: scratchId, scope: noFolder })).error, undefined)
        assert.equal(await readFile(path.join(scratchDir, 'cero.txt'), 'utf8'), 'desde cero')
        const sent = requests.find(request => JSON.stringify(request.body.messages).includes('Input owned by Pi') && request.body.tools && JSON.stringify(request.body.messages).includes(scratchId))
        assert(sent, 'The model is offered the tools of the session directory')
        assert(!JSON.stringify(sent.body.messages).includes('No local tools'))
        fixtureCalls = [{ name: 'read', args: { path: 'cero.txt' } }]
        assert.equal((await scratch.request({ ...value, id: scratchId, text: 'otra vez', scope: noFolder })).error, undefined)
        assert.deepEqual(await readdir(path.join(home, '.cas', 'sessions')), [scratchId], 'The same directory is used again')
        // A directory that disappeared is reported, not recreated.
        await rm(scratchDir, { recursive: true })
        assert.match(String((await scratch.request({ ...value, id: scratchId, text: 'y ahora', scope: noFolder })).error), /ya no existe/)
        assert.deepEqual(await readdir(path.join(home, '.cas', 'sessions')), [])
        fixtureCalls = []
      }
      console.log('Code: native edit, scope, plan, retry and session isolation OK')
      console.log('Chat: herramientas nativas, confianza temporal/persistente, permisos y destino OK')
    } finally { await chat.stop(); await rm(toolRoot, { recursive: true, force: true }) }

    assert.equal(requests[0].authorization, undefined)
    assert.equal(requests[0].body.stream, true)
    const sessionFile = repo.chatFile(id)!
    assert((await readFile(path.join(profile, 'pi-cas-v1', 'chat', 'sessions', sessionFile), 'utf8')).includes(value.text))
    const nativeSession = SessionManager.open(path.join(profile, 'pi-cas-v1', 'chat', 'sessions', sessionFile))
    // Pi records the level that was really chosen (it used to record `medium` for every level).
    assert.equal(nativeSession.getEntries().filter(entry => entry.type === 'thinking_level_change').at(-1)?.thinkingLevel, 'high')
    const assistant = nativeSession.getBranch().reverse().find(entry => entry.type === 'message' && entry.message.role === 'assistant')
    assert(assistant?.type === 'message' && assistant.message.role === 'assistant')
    const ordered = SessionManager.inMemory(profile)
    const orderedId = ordered.appendMessage({ ...assistant.message, content: [
      { type: 'thinking', thinking: 'Primero' },
      { type: 'text', text: 'Respuesta parcial' },
      { type: 'toolCall', id: 'fixture-tool-call', name: 'fixture', arguments: {} },
      { type: 'thinking', thinking: 'Segundo' },
      { type: 'thinking', thinking: 'Bloque reservado', redacted: true },
      { type: 'text', text: 'Respuesta final' },
    ] })
    const durations = new Map([[orderedId, new Map([[0, 1200], [3, 600]])]])
    assert.deepEqual(chatBranches(ordered, durations).messages[0]?.blocks, [
      { kind: 'reasoning', index: 0, text: 'Primero', durationMs: 1200 },
      { kind: 'text', index: 1, text: 'Respuesta parcial' },
      { kind: 'reasoning', index: 3, text: 'Segundo', durationMs: 600 },
      { kind: 'text', index: 5, text: 'Respuesta final' },
    ])
    assert(!(await readFile(path.join(profile, 'cas.sqlite'))).includes(Buffer.from(value.text)))
    assert.deepEqual((await chat.request({ action: 'read', id })).messages, reply.messages)
    assert.deepEqual((await chat.request({ action: 'read', id: randomUUID() })).messages, [])
    assert.equal((await chat.request({ ...value, text: 'Follow-up' })).messages?.length, 4)
    assert(JSON.stringify(requests.at(-1)?.body.messages).includes(value.text))

    const original = reply.messages?.find(m => m.role === 'assistant')?.id
    assert(original)
    const retry = { action: 'retry', id, response: original, model: model.id, effort: 'low' }
    assert(validChatRequest(retry))
    assert(!validChatRequest({ ...retry, response: '../foreign' }))
    assert((await chat.request({ ...retry, response: 'unknown' })).error)
    answerSuffix = 'alternativa'
    const alt = await chat.request(retry)
    assert.equal(alt.error, undefined)
    const alternate = alt.messages?.at(-1)
    assert(alternate?.id)
    assert.equal(alternate.text, 'Hola alternativa')
    assert.deepEqual(alternate.alternatives, [original, alternate.id])
    assert.equal(requests.at(-1)?.body.reasoning_effort, 'low')
    const payload = JSON.stringify(requests.at(-1)?.body.messages)
    assert.equal(payload.split(value.text).length - 1, 1)
    assert(!payload.includes('Follow-up'))
    assert(!payload.includes('Hola desde Pi'))

    // Selection is persisted in Pi and restores the continuation of the old branch.
    const selected = await chat.request({ action: 'select', id, response: alternate.id, target: original })
    assert.equal(selected.messages?.at(1)?.id, original)
    assert(selected.messages?.some(m => m.text === 'Follow-up'))
    assert.deepEqual((await chat.request({ action: 'read', id })).messages, selected.messages)
    const back = await chat.request({ action: 'select', id, response: original, target: alternate.id })
    assert.equal(back.messages?.at(-1)?.id, alternate.id)
    assert(!back.messages?.some(m => m.text === 'Follow-up'))
    assert(!(await chat.request({ ...value, text: 'Context on alternative' })).error)
    const continuation = JSON.stringify(requests.at(-1)?.body.messages)
    assert(continuation.includes('Hola alternativa'))
    assert(!continuation.includes('Hola desde Pi'))
    const beforeRetry = (await chat.request({ action: 'read', id })).messages

    fail = 503
    const failed = await chat.request({ ...retry, response: alternate.id })
    assert(failed.error)
    assert.deepEqual(failed.messages, beforeRetry)
    assert.deepEqual((await chat.request({ action: 'read', id })).messages, beforeRetry)
    fail = undefined
    hold = true
    chatDelta.length = 0
    const pendingRetry = chat.request({ ...retry, response: alternate.id })
    for (let i = 0; i < 100 && !chatDelta.some(delta => delta.kind === 'text'); i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert(chatDelta.some(delta => delta.kind === 'text' && delta.id === id))
    assert((await chat.request({ ...retry, response: alternate.id })).error)
    assert((await chat.request({ action: 'select', id, response: alternate.id, target: original })).error)
    await chat.request({ action: 'stop', id })
    const stoppedRetry = await pendingRetry
    assert(stoppedRetry.cancelled)
    assert.deepEqual(stoppedRetry.messages, beforeRetry)
    assert.deepEqual((await chat.request({ action: 'read', id })).messages, beforeRetry)
    // Recovery: Pi kept the message of a turn that failed, so the turn is retried from that message and the message is not added again.
    const failing = randomUUID()
    const unsent = await chat.request({ action: 'send', id: failing, model: JSON.stringify(['unknown', 'model']), effort: 'high', text: 'Sin guardar' })
    assert(unsent.error)
    assert.equal(unsent.persisted, false, 'Un envío rechazado antes de Pi no deja mensaje')
    hold = false
    disconnected = false
    fail = 503
    const broken = await chat.request({ action: 'send', id: failing, model: model.id, effort: 'high', text: 'Mensaje que Pi guarda' })
    assert(broken.error)
    assert.equal(broken.persisted, true, 'Pi guardó el mensaje aunque el proveedor falló')
    assert.deepEqual(broken.messages?.map(m => m.role), ['user'])
    const keptUser = broken.messages![0]!.id!
    assert(!validChatRequest({ action: 'retry', id: failing, response: keptUser, user: keptUser, model: model.id, effort: 'high' }), 'Una sola de las dos referencias')
    assert(validChatRequest({ action: 'retry', id: failing, user: keptUser, model: model.id, effort: 'high' }))
    assert((await chat.request({ action: 'retry', id: failing, user: 'desconocido', model: model.id, effort: 'high' })).error)
    fail = undefined
    answerSuffix = 'tras reintentar'
    const resumedTurn = await chat.request({ action: 'retry', id: failing, user: keptUser, model: model.id, effort: 'high' })
    assert.equal(resumedTurn.error, undefined)
    assert.deepEqual(resumedTurn.messages?.map(m => m.role), ['user', 'assistant'], 'El mensaje no se duplica')
    assert.equal(resumedTurn.messages![0]!.id, keptUser)
    assert.equal(resumedTurn.messages![1]!.text, 'Hola tras reintentar')
    assert.equal(JSON.stringify(requests.at(-1)?.body.messages).split('Mensaje que Pi guarda').length - 1, 1)
    assert((await chat.request({ action: 'retry', id: failing, user: keptUser, model: model.id, effort: 'high' })).error, 'Ya tiene respuesta: no es un turno sin respuesta')
    answerSuffix = 'desde Pi'
    hold = false
    disconnected = false
    answerSuffix = 'desde Pi'
    const manager = SessionManager.open(path.join(profile, 'pi-cas-v1', 'chat', 'sessions', sessionFile))
    beginRetry(manager, reply.messages![0].id!, manager.getLeafId()!)
    assert.deepEqual((await chat.request({ action: 'read', id })).messages, beforeRetry)
    const resumed = await chat.request({ ...value, text: 'After interruption' })
    assert.equal(resumed.error, undefined)
    assert(resumed.messages?.some(m => m.text === 'Context on alternative'))


    for (const [status, expected] of [[401, /autenticación/], [429, /límite/], [503, /comunicar/]] as const) {
      fail = status
      const error = await chat.request({ ...value, id: randomUUID() })
      assert.match(error.error ?? '', expected)
      assert(!JSON.stringify(error).includes(privateServerError))
      assert(!error.messages?.some(m => m.role === 'assistant'))
    }
    fail = undefined
    hold = true
    const cancelling = randomUUID()
    const running = chat.request({ ...value, id: cancelling })
    for (let i = 0; i < 100 && !chatDelta.some(delta => delta.kind === 'text' && delta.id === cancelling); i++) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert(chatDelta.some(delta => delta.kind === 'text' && delta.id === cancelling))
    assert((await chat.request({ ...value, id: randomUUID() })).error)
    await chat.request({ action: 'stop', id: cancelling })
    assert.equal((await running).cancelled, true)
    for (let i = 0; i < 30 && !disconnected; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert(disconnected)
    hold = false
    const fixtureKey = 'local-chat-fixture-key'
    const login = await catalog.request({ action: 'login', id: model.provider, method: 'api_key' })
    assert(login.login?.prompt)
    await catalog.request({ action: 'answer', prompt: login.login.prompt.id, value: fixtureKey })
    for (let i = 0; i < 100 && (await catalog.request({ action: 'status' })).login?.active; i++) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    const withAuth = await chat.request({ ...value, id: randomUUID() })
    assert(!withAuth.error)
    assert.equal(requests.at(-1)?.authorization, 'Bearer ' + fixtureKey)
    assert(!JSON.stringify(withAuth).includes(fixtureKey))

    ipcMain.handle('catalog:request', (_event, request) => catalog!.request(request))
    ipcMain.handle('persistence:request', (_event, request) => persistenceRequest(repo, request))
    const folderConfirm = folderConfirmation()
    const folderRegistry = localFolders(db, folderConfirm.cancel, () => window?.webContents.send('environment:trust-changed'))
    const workspaceRegistry = workspaces(db, folderRegistry)
    let folderPrompts = 0
    let chatFolderPrompts = 0
    let pickedFolder = profile
    const pickQueue: string[] = []
    ipcMain.handle('environment:request', (_event, request) => environmentRequest(request, folderRegistry, {
      pick: async () => pickQueue.shift() ?? pickedFolder,
      confirmChat: canonical => folderConfirm.requestChat(canonical, challenge => {
        chatFolderPrompts++
        window!.webContents.send('environment:trust-challenge', challenge)
      }),
      confirm: canonical => folderConfirm.request(canonical, challenge => {
        folderPrompts++
        window!.webContents.send('environment:trust-challenge', challenge)
      }),
    }, workspaceRegistry))
    ipcMain.handle('environment:trust-decision', (_event, decision) => folderConfirm.respond(decision))
    const gitReader = gitService(executionProtection(profile))
    const gitChanges = gitWatcher(() => window?.webContents.send('git:changed'), 100)
    const gitIpc = gitController(workspaceRegistry, gitReader, gitChanges, () => worktreeLinks(db))
    ipcMain.handle('git:request', (_event, request) => gitIpc.request(request))
    const worktreeIpc = worktreeController(() => worktreeSessions({ spaces: () => workspaceRegistry, links: () => worktreeLinks(db), service: () => worktreeService(executionProtection(profile), () => worktreeLinks(db)) }))
    ipcMain.handle('worktree:request', (_event, request) => worktreeIpc.request(request))
    ipcMain.handle('chat:request', (_event, request) => chat!.request(request))
    ipcMain.handle('code:request', (_event, request) => code!.request(request))
    ipcMain.handle('theme:set', () => false)
    ipcMain.handle('win:zoom', () => {})
    let saveDialogs = 0
    ipcMain.handle('attachment:save', (_event, copy) => validAttachmentCopy(copy)
      ? saveAttachmentCopy(window!, copy, profile, async (_owner, options) => {
        saveDialogs++
        assert.equal(path.dirname(options.defaultPath!), profile)
        return { canceled: false, filePath: path.join(profile, 'copia-' + path.basename(options.defaultPath!)) }
      }) : 'error')
    assert(!validAttachmentCopy({ name: '../fuera.txt', bytes: new Uint8Array([1]) }))
    assert(!validAttachmentCopy({ name: 'vacío.txt', bytes: new Uint8Array() }))
    assert(!validAttachmentCopy({ name: 'texto.txt', bytes: 'no son bytes' }))
    assert(!validAttachmentCopy({ name: 'texto.txt', bytes: new Uint8Array([1]), path: path.join(profile, 'no-autorizado.txt') }))
    const owner = { isDestroyed: () => false } as BrowserWindow
    assert.equal(await saveAttachmentCopy(owner, { name: 'x.txt', bytes: new Uint8Array([1]) }, profile,
      async () => ({ canceled: true, filePath: '' })), 'cancelled')
    assert.equal(await saveAttachmentCopy(owner, { name: 'x.txt', bytes: new Uint8Array([1]) }, profile,
      async () => ({ canceled: false, filePath: path.join(profile, 'no-existe', 'x.txt') })), 'error')
    let suggested: string | undefined
    assert.equal(await saveAttachmentCopy(owner, { name: 'NUL.txt', bytes: new Uint8Array([1]) }, profile,
      async (_owner, options) => { suggested = options.defaultPath; throw new Error('dialog failed') }), 'error')
    assert.equal(suggested, path.join(profile, '_NUL.txt'))
    // Cronología hides the reasoning by default; this window checks the live reasoning block, so it starts with everything shown.
    assert(!(await persistenceRequest(repo, { action: 'save', changes: { prefs: { timeline: classicTimeline() } } })).error)
    window = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: {
      preload: path.resolve('dist-electron/preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: false,
    } })
    await window.loadFile(path.resolve('dist/index.html'))
    const requestsBeforeEnvironment = requests.length
    const inspected = await window.webContents.executeJavaScript(`(async () => {
      const snapshot = await desktop.environment({ action: 'snapshot' })
      const context = await desktop.environment({
        action: 'inspect',
        inference: { model: ${JSON.stringify(model.id)}, effort: 'high' },
        execution: { environmentId: 'local', folderId: ${JSON.stringify(randomUUID())} },
      })
      const forged = await desktop.environment({
        action: 'inspect', execution: { environmentId: 'local', path: 'C:/private', trust: 'granted' },
      })
      return {
        local: snapshot.environments[0].id,
        inference: context.inspection.inference.location,
        trust: context.inspection.folder.trust,
        authorized: context.inspection.folder.authorizedCapabilities,
        executable: context.inspection.effectiveCapabilities['process.execute'].status,
        rejected: !!forged.error,
        requireDisabled: typeof require === 'undefined',
      }
    })()`)
    assert.deepEqual(inspected, {
      local: 'local', inference: 'unknown', trust: 'unknown', authorized: [],
      executable: 'unavailable', rejected: true, requireDisabled: true,
    })
    assert.equal(requests.length, requestsBeforeEnvironment)
    const trustFlow = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          const result = predicate()
          if (result) return result
          await new Promise(resolve => setTimeout(resolve, 30))
        }
      }
      const originalTheme = document.documentElement.dataset.theme
      for (const theme of ['light', 'dark']) {
        document.documentElement.dataset.theme = theme
        const selection = desktop.environment({ action: 'select-folder' })
        const modal = await until(() => document.querySelector('dialog.folder-trust[open]'))
        if (!modal) return 'missing confirmation modal'
        if (!modal.textContent.includes('¿Confiás en esta carpeta?') || !modal.textContent.includes('No es un sandbox') || !modal.textContent.includes('fuera de esta carpeta')) return 'missing local execution scope'
        if (modal.querySelector('.folder-trust-path').textContent.toLowerCase() !== ${JSON.stringify(profile.toLowerCase())}) return 'incorrect folder path'
        const buttons = Array.from(modal.querySelectorAll('button'))
        if (buttons.map(button => button.textContent).join('|') !== 'Cancelar|Confiar') return 'unexpected confirmation actions'
        if (theme === 'light' && document.activeElement !== buttons[0]) return 'unsafe initial focus'
        buttons[theme === 'light' ? 0 : 1].click()
        const result = await selection
        if (theme === 'light' ? !result.cancelled : !result.folder) return 'incorrect confirmation result'
        if (!await until(() => !document.querySelector('dialog.folder-trust'))) return 'confirmation not dismissed'
      }
      document.documentElement.dataset.theme = originalTheme
      const repeated = await desktop.environment({ action: 'select-folder' })
      if (!repeated.folder || document.querySelector('dialog.folder-trust')) return false
      const inspected = await desktop.environment({ action: 'inspect', execution: { environmentId: 'local', folderId: repeated.folder.selection.folderId, mode: 'local-trusted' } })
      return inspected.inspection?.folder?.localExecutionAuthorized === true && Object.values(inspected.inspection.effectiveCapabilities).every(capability => capability.status === 'unavailable')
    })()`)
    assert.equal(trustFlow, true)
    assert.equal(folderPrompts, 2)
    const png = await window.webContents.executeJavaScript(`(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 4
      return canvas.toDataURL('image/png').split(',')[1]
    })()`)
    const selectedFile = path.join(profile, 'selector.png')
    const removedFile = path.join(profile, 'quitar.png')
    await writeFile(selectedFile, Buffer.from(png, 'base64'))
    await writeFile(removedFile, Buffer.from(png, 'base64'))
    const debuggerApi = window.webContents.debugger
    debuggerApi.attach('1.3')
    await debuggerApi.sendCommand('Page.enable')
    await debuggerApi.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
    const chooser = new Promise<number | undefined>(resolve => {
      const timeout = setTimeout(() => resolve(undefined), 5000)
      debuggerApi.on('message', function opened(_event, method, params) {
        if (method !== 'Page.fileChooserOpened') return
        clearTimeout(timeout)
        debuggerApi.removeListener('message', opened)
        resolve(params.backendNodeId)
      })
    })
    const pickerResult = await debuggerApi.sendCommand('Runtime.evaluate', { userGesture: true, awaitPromise: true, returnByValue: true, expression: `(async () => {
      const waitFor = async selector => {
        for (let i=0;i<100;i++) {
          const element = document.querySelector(selector)
          if (element) return element
          await new Promise(resolve => setTimeout(resolve, 25))
        }
      }
      const attach = await waitFor('.composer [data-tip=Adjuntar]')
      if (!attach) return 'missing attachments button'
      attach.click()
      await waitFor('.menu button')
      const actions = [...document.querySelectorAll('.menu button')]
      // 2.8: Chat's menu in the order of its reference; only upload, folders and the two submenus can be used.
      const labels = actions.map(button => button.querySelector('.txt').textContent)
      if (labels.join('|') !== 'Subir|Tus artefactos|Agregar desde Google Drive|Agregar carpeta|Grabar una Skill|Sistema de diseño|Plugins|Investigación|Memoria') return 'wrong menu: ' + labels.join('|')
      const enabled = actions.filter(button => !button.disabled).map(button => button.querySelector('.txt').textContent)
      if (enabled.join('|') !== 'Subir|Agregar carpeta|Sistema de diseño|Plugins') return 'wrong available actions: ' + enabled.join('|')
      const pick = actions.find(button => button.textContent.includes('Subir'))
      if (!pick || pick.disabled) return 'missing actionable file picker'
      pick.click()
      return true
    })()` })
    assert(!pickerResult.exceptionDetails, JSON.stringify(pickerResult.exceptionDetails))
    assert.equal(pickerResult.result.value, true)
    const backendNodeId = await chooser
    assert(backendNodeId, 'The native file chooser was not requested')
    await debuggerApi.sendCommand('DOM.setFileInputFiles', { backendNodeId, files: [selectedFile, removedFile] })
    await debuggerApi.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false })
    debuggerApi.detach()
    const requestsBeforeUi = requests.length
    streamMarkdown = true
    const rendered = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          if (predicate()) return true
          await new Promise(resolve => setTimeout(resolve, 30))
        }
        return false
      }
      if (!await until(() => document.querySelector('.model-select')?.textContent.includes('fixture-chat'))) return 'missing model'
      const controls = ['[data-tip=Adjuntar]', '[data-tip=Dictar]', '[aria-label="Opciones de dictado"]', '[data-tip="Modo de voz"]']
      const composerComplete = () => controls.every(selector => document.querySelector('.composer ' + selector)?.getBoundingClientRect().width)
      if (!composerComplete() || !document.querySelector('.selrow').innerText.includes('Proyecto o carpeta')) return 'missing home controls'
      const thumbnail = name => document.querySelector('.atts img[alt="' + name + '"]')
      const remove = name => document.querySelector('.atts button[aria-label="Quitar ' + name + '"]')
      if (!await until(() => thumbnail('selector.png') && thumbnail('quitar.png'))) return 'file picker image lacks a thumbnail'
      remove('quitar.png').click()
      if (!await until(() => !thumbnail('quitar.png'))) return 'selector image was not removed'

      const box = document.querySelector('textarea[aria-label=Mensaje]')
      const text = new DataTransfer()
      text.setData('text/plain', 'UI Chat fixture')
      if (!box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: text, bubbles: true, cancelable: true }))) return 'normal text paste was blocked'
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, text.getData('text/plain'))
      box.dispatchEvent(new Event('input', { bubbles: true }))
      // The home composer grows with long text (up to its maximum) and keeps its controls in the bottom row.
      {
        const set = value => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, value); box.dispatchEvent(new Event('input', { bubbles: true })) }
        const shortHeight = box.getBoundingClientRect().height
        set(Array.from({ length: 30 }, (_, i) => 'línea ' + i).join('\\n'))
        await new Promise(resolve => setTimeout(resolve, 150))
        const grown = box.getBoundingClientRect().height, row = box.closest('.composer').querySelector('.comp-act').getBoundingClientRect()
        if (grown < shortHeight + 100 || grown > 245) return 'home writing area must grow up to its maximum: ' + shortHeight + ' -> ' + grown
        if (row.top < box.getBoundingClientRect().bottom - 1 || box.scrollHeight <= box.clientHeight) return 'home controls must stay below a scrolling writing area'
        set(text.getData('text/plain'))
        await new Promise(resolve => setTimeout(resolve, 100))
      }

      const transfer = new DataTransfer()
      const pixels = Uint8Array.from(atob(${JSON.stringify(png)}), char => char.charCodeAt(0))
      transfer.items.add(new File([pixels], 'portapapeles.png', { type: 'image/png' }))
      const imagePaste = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
      box.dispatchEvent(imagePaste)
      if (!imagePaste.defaultPrevented || !await until(() => thumbnail('portapapeles.png'))) return 'image paste not attached'

      const drop = new DataTransfer()
      drop.items.add(new File([pixels], 'arrastrada.png', { type: 'image/png' }))
      drop.items.add(new File(['%PDF-1.4'], 'sin-soporte.pdf', { type: 'application/pdf' }))
      box.dispatchEvent(new DragEvent('drop', { dataTransfer: drop, bubbles: true, cancelable: true }))
      if (!await until(() => thumbnail('arrastrada.png') && remove('sin-soporte.pdf'))) return 'file drop not attached'

      document.querySelector('button[aria-label=Enviar]').click()
      if (!await until(() => document.body.innerText.includes('Formato no compatible'))) return 'send did not explain attachment limitation'
      if (box.value !== 'UI Chat fixture' || !thumbnail('portapapeles.png') || !thumbnail('arrastrada.png') || !remove('sin-soporte.pdf')) return 'send silently discarded draft or files'
      if (document.querySelector('.reply')) return 'an unsupported attachment was submitted'
      remove('sin-soporte.pdf').click()
      const notes = new DataTransfer()
      notes.items.add(new File(['\ufeffarchivo de prueba'], 'notas.txt', { type: 'text/plain' }))
      box.dispatchEvent(new DragEvent('drop', { dataTransfer: notes, bubbles: true, cancelable: true }))
      if (!await until(() => remove('notas.txt'))) return 'supported notes were not attached'
      if (!await until(() => document.querySelector('button[aria-label=Enviar]'))) return 'missing send button'
      document.querySelector('button[aria-label=Enviar]').click()
      if (!await until(() => document.querySelector('.exec-bulb[data-receiving=true]'))) return 'missing live reasoning'
      if (!await until(() => document.querySelector('.act-line[data-phase=reasoning] .act-label')?.textContent === 'Pensando')) return 'missing independent status'
      const toggle = document.querySelector('.exec-reasoning-toggle')
      if (toggle.getAttribute('aria-expanded') !== 'false') return 'reasoning must start collapsed'
      toggle.click()
      if (!await until(() => document.querySelector('.exec-reasoning-text h3')?.textContent === 'Razonamiento de prueba' && !!document.querySelector('.exec-reasoning-text li'))) return 'missing reasoning text'
      if (document.querySelector('.act-line .act-chevron')) return 'the Chat line must not show a decorative chevron'
      if (document.querySelector('.am > .md')) return 'reasoning mixed with the response'
      if (!composerComplete() || !document.querySelector('.reply .model-select')) return 'missing conversation controls'
      // 2.8: the same mode selector as on the home composer, with Chat's two modes.
      const mode = document.querySelector('.reply .foot .sel')
      if (mode?.textContent !== 'Automático') return 'missing conversation mode selector'
      mode.click()
      if (!await until(() => document.querySelectorAll('.menu .mi').length === 2)) return 'conversation mode menu must offer two modes'
      if ([...document.querySelectorAll('.menu .mi .txt')].map(item => item.firstChild.textContent).join('|') !== 'Manual|Automático') return 'wrong chat modes'
      document.querySelectorAll('.menu .mi')[0].click()
      if (!await until(() => mode.textContent === 'Manual')) return 'conversation mode was not changed'
      mode.click(); if (!await until(() => document.querySelectorAll('.menu .mi').length === 2)) return 'mode menu did not reopen'
      document.querySelectorAll('.menu .mi')[1].click()
      if (!await until(() => mode.textContent === 'Automático')) return 'conversation mode was not restored'
      if (document.querySelectorAll('.um-atts img').length !== 3 || !document.querySelector('.um-atts .att.doc[title="notas.txt"]')) return 'submitted attachments are not visible'
      return true
    })()`)
    assert.equal(rendered, true)
    // Composer layout: compact for short text; long text moves the controls to an independent bottom row and only the writing area scrolls.
    const composerLayout = await window.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      const until = async test => { for (let i = 0; i < 80; i++) { if (test()) return true; await wait(25) } return false }
      const box = document.querySelector('.reply textarea[aria-label=Mensaje]')
      if (!box) return 'missing conversation composer'
      const setText = value => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, value); box.dispatchEvent(new Event('input', { bubbles: true })) }
      const original = box.value
      const composer = () => document.querySelector('.reply .composer')
      const row = () => composer().querySelector('.comp-act')
      setText('corto')
      if (!await until(() => !composer().classList.contains('col'))) return 'short text must stay compact'
      const compactAttach = composer().querySelector('.lplus [data-tip=Adjuntar]')
      if (!compactAttach) return 'compact attach button missing'
      setText(Array.from({ length: 4 }, (_, i) => 'línea ' + i).join('\\n'))
      if (!await until(() => composer().classList.contains('col'))) return 'multi-line text must expand the composer'
      const inside = () => {
        const c = composer().getBoundingClientRect(), t = box.getBoundingClientRect(), r = row().getBoundingClientRect()
        const attach = row().querySelector('[data-tip=Adjuntar]')
        if (!attach) return 'attach button must be in the bottom row'
        if (r.top < t.bottom - 1) return 'controls must sit below the writing area'
        if (r.bottom > c.bottom + 1 || r.top < c.top) return 'controls must stay inside the composer'
        if (attach.getBoundingClientRect().left > r.left + 40) return 'attach must be bottom-left'
        if (row().querySelector('.send, .stop, [aria-label=Enviar]') && row().querySelector('.send').getBoundingClientRect().right < r.right - 40) return 'send must be bottom-right'
        if (t.width < c.width - 60) return 'writing area must use the full inner width'
        return true
      }
      const first = inside()
      if (first !== true) return first
      const before = row().getBoundingClientRect().height
      setText(Array.from({ length: 60 }, (_, i) => 'línea larga ' + i).join('\\n'))
      await wait(150)
      if (box.getBoundingClientRect().height > 245) return 'writing area exceeded its maximum height'
      if (box.scrollHeight <= box.clientHeight) return 'long text must scroll inside the writing area'
      if (inside() !== true || Math.abs(row().getBoundingClientRect().height - before) > 1) return 'controls moved with long text'
      setText('x'.repeat(2))
      await wait(100)
      if (!composer().classList.contains('col')) return 'layout must not flip back while text remains'
      setText('')
      if (!await until(() => !composer().classList.contains('col'))) return 'empty draft must return to the compact layout'
      setText(original)
      await wait(50)
      return true
    })()`)
    assert.equal(composerLayout, true)
    const motionStatus = window.webContents.debugger
    motionStatus.attach('1.3')
    await motionStatus.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    assert.deepEqual(await window.webContents.executeJavaScript(`['.exec-bulb', '.act-label'].map(selector =>
      getComputedStyle(document.querySelector(selector)).animationName)`), ['none', 'none'])
    motionStatus.detach()
    assert(continueReasoning)
    continueReasoning()
    assert.equal(await window.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 100; i++) {
        if (document.querySelector('.exec-reasoning-text li:last-child strong')?.textContent === 'fragmento') {
          return !!document.querySelector('.exec-bulb[data-receiving=true]') && !document.querySelector('.am > .md')
        }
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return false
    })()`), true)
    assert(startMarkdown)
    startMarkdown()
    const streaming = await window.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 100; i++) {
        if (document.querySelector('.am > .md .hljs-keyword')?.textContent === 'const') {
          return document.querySelector('.am > .md h2')?.textContent === 'Hola desde Pi' &&
            !document.querySelector('.exec-bulb[data-receiving=true], [aria-label=Reintentar]') &&
            !document.querySelector('.act-line') &&
            Number(document.querySelector('.exec-reasoning-duration')?.dateTime.slice(2, -1)) > 0
        }
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return false
    })()`)
    assert.equal(streaming, true)
    const assertThemes = async (complete: boolean) => {
      const colors: string[] = []
      for (const theme of ['light', 'dark']) {
        colors.push(await window!.webContents.executeJavaScript(`(async () => {
          document.documentElement.dataset.theme = '${theme}'
          const root = document.querySelector('.am > .md')
          const frame = root?.querySelector('.md-code')
          if (!frame || !root.querySelector('.hljs-keyword')) throw new Error('Code frame is missing')
          if (${complete} && !['table', '.md-check.on', '.katex'].every(selector => root.querySelector(selector))) {
            throw new Error('Final Markdown is missing formatted content')
          }
          if (frame.getBoundingClientRect().width <= 0) throw new Error('Code frame is not visible')
          return getComputedStyle(frame).backgroundColor
        })()`))
      }
      assert.notEqual(colors[0], colors[1], 'Code must use the active theme')
    }
    await assertThemes(false)
    assert(continueMarkdown)
    continueMarkdown()
    const followed = await window.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 100; i++) {
        const lastLine = document.querySelector('.am > .md ul li:last-child')
        if (lastLine?.textContent === 'Línea 75') {
          await new Promise(resolve => setTimeout(resolve, 300))
          if (document.querySelector('.act-line') || !document.querySelector('[aria-label=Detener]') ||
              document.querySelector('.am > .md .md-table, [aria-label=Reintentar]')) return 'response finished before the last chunk'
          const scroll = lastLine.closest('.scroll')
          const visible = lastLine.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().bottom
          return visible || 'partial response rendered below the viewport'
        }
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return 'second text delta never reached the DOM'
    })()`)
    assert.equal(followed, true)
    await window.webContents.executeJavaScript(`(async () => {
      const scroll = document.querySelector('.am > .md').closest('.scroll')
      scroll.scrollTop = 0
      scroll.dispatchEvent(new Event('scroll'))
    })()`)
    assert(appendMarkdown)
    appendMarkdown()
    assert.equal(await window.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 100; i++) {
        const line = document.querySelector('.am > .md ul li:last-child')
        if (line?.textContent === 'Última línea en streaming') {
          const scrollTop = line.closest('.scroll').scrollTop
          if (scrollTop !== 0) return 'manual scroll was overridden: ' + scrollTop
          return !document.querySelector('.act-line')
        }
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return 'third text delta never reached the DOM'
    })()`), true)
    assert(finishMarkdown)
    finishMarkdown()
    const finished = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          if (predicate()) return true
          await new Promise(resolve => setTimeout(resolve, 30))
        }
        return false
      }
      if (!await until(() => document.querySelector('[aria-label=Reintentar]') && document.querySelector('.am > .md .md-table'))) return false
      if (document.querySelector('.act-line, .exec-status')) return false
      await new Promise(resolve => setTimeout(resolve, 1100))
      const reasoningDuration = document.querySelector('.exec-reasoning-duration')?.dateTime
      return Number(reasoningDuration?.slice(2, -1)) > 0 &&
        document.querySelector('.exec-reasoning-text li:last-child strong')?.textContent === 'fragmento'
    })()`)
    assert.equal(finished, true)
    await assertThemes(true)
    const copiedAndRetried = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          if (predicate()) return true
          await new Promise(resolve => setTimeout(resolve, 30))
        }
        return false
      }
      const codeCopy = document.querySelector('.md-copy')
      let copied
      let resolveCopy
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: () => Promise.reject(new Error('Denied'))
      } })
      codeCopy.click()
      if (!await until(() => codeCopy.getAttribute('aria-label') === 'No se pudo copiar')) return 'copy falsely reported success'
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: text => new Promise(resolve => { copied = text; resolveCopy = resolve })
      } })
      codeCopy.click()
      if (!await until(() => resolveCopy && codeCopy.disabled)) return 'copy did not wait for the clipboard'
      if (codeCopy.getAttribute('aria-label') === 'Copiado') return 'copy confirmed too early'
      resolveCopy()
      if (!await until(() => codeCopy.getAttribute('aria-label') === 'Copiado')) return 'copy did not confirm success'
      if (copied !== 'const n = 1') return 'copy changed the code'
      const tableCopy = document.querySelector('[aria-label="Copiar tabla"]')
      tableCopy.click()
      if (!await until(() => copied?.startsWith('Campo'))) return 'table was not copied'
      resolveCopy()
      if (copied !== "Campo\\tValor\\nTotal\\t1\\nTexto\\t'=1+1") return 'invalid table clipboard text'
      delete navigator.clipboard
      const retry = document.querySelector('[aria-label=Reintentar]')
      if (!retry) return 'missing retry button'
      retry.click()
      if (!await until(() => document.querySelector('[aria-label="Alternativa activa"]')?.textContent === '2/2')) return document.body.innerText
      if (document.querySelector('.exec-reasoning')) return 'reasoning leaked into the alternative'
      document.querySelector('[aria-label="Respuesta anterior"]').click()
      if (!await until(() => document.querySelector('[aria-label="Alternativa activa"]')?.textContent === '1/2')) return 'selection did not change'
      if (!document.querySelector('.exec-reasoning')) return 'native reasoning was lost switching alternatives'
      if ([...document.querySelectorAll('.um')].length !== 1) return 'duplicated user message'
      return typeof require === 'undefined'
    })()`)
    assert.equal(copiedAndRetried, true)
    const headerMenu = await window.webContents.executeJavaScript(`(async () => {
      const wait = async selector => { for(let i=0;i<100;i++){ const item=document.querySelector(selector); if(item)return item; await new Promise(r=>setTimeout(r,20)) } throw new Error('Menu unavailable') }
      const button = await wait('.ctx.chat-context button[aria-label="Opciones"]')
      const bounds = button.getBoundingClientRect()
      const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      if (!button.contains(hit)) return 'titlebar overlays the menu button'
      hit.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      const menu = await wait('.menu')
      const labels = [...menu.querySelectorAll('.mi .txt')].map(item => item.textContent)
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
      await new Promise(r=>setTimeout(r,50))
      const sidebar = await wait('.sidebar .item.on .dots')
      sidebar.click()
      const sidebarMenu = await wait('.menu')
      const sidebarLabels = [...sidebarMenu.querySelectorAll('.mi .txt')].map(item=>item.textContent)
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
      return { labels, sidebarLabels }
    })()`)
    assert.deepEqual(headerMenu.labels, ['Fijar', 'Cambiar nombre', 'Agregar al proyecto', 'Compartir', 'Archivar', 'Eliminar'])
    assert.deepEqual(headerMenu.labels, headerMenu.sidebarLabels)
    const titleUi = await window.webContents.executeJavaScript(`(async () => {
      const until = async check => { for(let i=0;i<100;i++){ const result=check(); if(result)return result; await new Promise(r=>setTimeout(r,20)) } throw new Error('UI title timeout') }
      await until(()=>document.querySelector('.ctx.chat-context')?.textContent.includes('Título de prueba'))
      await until(()=>document.querySelector('.sidebar .item.on')?.textContent.includes('Título de prueba'))
      document.querySelector('.ctx.chat-context button').click()
      const rename = await until(()=>[...document.querySelectorAll('.menu .mi')].find(item=>item.textContent.includes('Cambiar nombre')))
      rename.click()
      const input = await until(()=>document.querySelector('[role="dialog"][aria-label="Cambiar nombre"] input'))
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Nombre elegido por el usuario')
      input.dispatchEvent(new Event('input',{bubbles:true}))
      const save = [...document.querySelectorAll('[role="dialog"][aria-label="Cambiar nombre"] button')].find(item=>item.textContent==='Guardar')
      save.click()
      await until(()=>document.querySelector('.ctx.chat-context')?.textContent.includes('Nombre elegido por el usuario'))
      await until(()=>document.querySelector('.sidebar .item.on')?.textContent.includes('Nombre elegido por el usuario'))
      ;[...document.querySelectorAll('.sb-nav button')].find(button=>button.textContent.includes('Tu biblioteca')).click()
      await until(()=>document.querySelector('.lib')?.textContent.includes('Nombre elegido por el usuario'))
      ;[...document.querySelectorAll('.sidebar .item')].find(item=>item.textContent.includes('Nombre elegido por el usuario')).click()
      await until(()=>document.querySelector('.ctx.chat-context')?.textContent.includes('Nombre elegido por el usuario'))
      return true
    })().catch(error=>String(error.stack))`)
    assert.equal(titleUi, true)
    const named = (repo.ui().convs as { title: string; titleSource?: string }[]).find(item => item.title === 'Nombre elegido por el usuario')
    assert.equal(named?.titleSource, 'manual')
    const cachedConversations = repo.ui().convs as Record<string, unknown>[]
    const renamed = cachedConversations.find(item => item.title === 'Nombre elegido por el usuario')!
    repo.saveUi({ convs: cachedConversations.map(item => item.id === renamed.id ? { ...item, title: 'Snapshot anterior', titleSource: 'provisional' } : item) })
    assert.equal(repo.chatTitle(String(renamed.id))?.title, 'Nombre elegido por el usuario')



    assert.equal(requests.length - requestsBeforeUi, 2, 'Only the accepted multimodal send and retry should reach Pi')
    const multimodalContent = (request: typeof requests[number]) =>
      (request.body.messages as { role: string; content: unknown }[]).find(message => message.role === 'user')?.content
    const sentContent = multimodalContent(requests[requestsBeforeUi])
    assert(Array.isArray(sentContent))
    assert.equal(sentContent.filter(block => block.type === 'image_url').length, 3)
    assert(sentContent.some(block => block.type === 'text' && block.text === 'UI Chat fixture\n\n<file name="notas.txt">\narchivo de prueba\n</file>'))
    assert.deepEqual(multimodalContent(requests[requestsBeforeUi + 1]), sentContent)
    const imageUpload = { name: 'solo.png', mimeType: 'image/png', bytes: new Uint8Array(Buffer.from(png, 'base64')) }
    const withImage = { ...value, text: '', id: randomUUID(), uploads: [imageUpload] }
    const beforeRejected = requests.length
    const incompatible = await chat.request({ ...withImage, model: textModel.id })
    assert.match(incompatible.error ?? '', /no admite imágenes/)
    assert(!repo.chatFile(withImage.id))
    assert((await chat.request({ ...withImage, uploads: [imageUpload, imageUpload, imageUpload, imageUpload, imageUpload] })).error)
    assert((await chat.request({ ...withImage, uploads: [{ ...imageUpload, name: '../solo.png' }] })).error)
    assert((await chat.request({ ...withImage, uploads: [{ ...imageUpload, mimeType: 'image/jpeg' }] })).error)
    assert((await chat.request({ ...withImage, uploads: [{ ...imageUpload, bytes: new Uint8Array(5 * 1024 * 1024 + 1) }] })).error)
    assert.equal(requests.length, beforeRejected)
    const imageOnly = await chat.request(withImage)
    assert.equal(imageOnly.error, undefined)
    assert.equal(imageOnly.messages?.[0].text, '')
    assert.equal(imageOnly.messages?.[0].attachments?.[0].name, 'solo.png')
    const imageOnlyContent = multimodalContent(requests.at(-1)!)
    assert(Array.isArray(imageOnlyContent) && imageOnlyContent.length === 1 && imageOnlyContent[0].type === 'image_url')
    assert.deepEqual((await chat.request({ action: 'read', id: withImage.id })).messages, imageOnly.messages)
    const beforeModelChange = requests.length
    assert.match((await chat.request({ ...value, id: withImage.id, model: textModel.id })).error ?? '', /no admite las imágenes/)
    const other = (await catalog.request({ action: 'endpoint', kind: 'ollama', name: 'Other isolated route',
      url: 'http://localhost:' + address.port + '/v1' })).catalog?.models.find(entry => entry.provider !== model.provider && entry.modelId === model.modelId)
    assert(other?.input?.includes('image'))
    repo.setModel(other.id, true)
    assert.match((await chat.request({ ...value, id: withImage.id, model: other.id })).error ?? '', /otro proveedor o endpoint/)
    assert.equal(requests.length, beforeModelChange)
    for (const outcome of ['error', 'cancelled']) {
      fail = outcome === 'error' ? 429 : undefined
      hold = outcome === 'cancelled'
      const status = await window.webContents.executeJavaScript(`(async () => {
        const until = async selector => {
          for (let i = 0; i < 100; i++) {
            const element = document.querySelector(selector)
            if (element) return element
            await new Promise(resolve => setTimeout(resolve, 30))
          }
          return null
        }
        document.querySelector('[aria-label=Reintentar]').click()
        if ('${outcome}' === 'cancelled') {
          if (!await until('.am > .md')) return 'missing response before cancelling'
          document.querySelector('[aria-label=Detener]').click()
        }
        if (!await until('.exec-status[data-phase=${outcome}]')) return 'missing terminal phase'
        if (document.querySelector('.exec-mark')?.dataset.active !== 'false') return 'activity did not stop'
        if (document.querySelector('[aria-label="Alternativa activa"]')?.textContent !== '1/2') return 'prior response was not restored'
        if (!document.querySelector('.exec-reasoning')) return 'prior reasoning was not restored'
        return true
      })()`)
      assert.equal(status, true)
    }
    hold = false
    fail = 429
    const rejectedAndRestored = await window.webContents.executeJavaScript(`(async () => {
      const box = document.querySelector('textarea[aria-label=Mensaje]')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Borrador que debe conservarse')
      box.dispatchEvent(new Event('input', { bubbles: true }))
      const files = new DataTransfer()
      files.items.add(new File(['texto elegido'], 'conservar.txt', { type: 'text/plain' }))
      box.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }))
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          if (predicate()) return true
          await new Promise(resolve => setTimeout(resolve, 30))
        }
        return false
      }
      if (!await until(() => document.querySelector('.atts [aria-label="Quitar conservar.txt"]'))) return 'missing draft file'
      const usersBefore = document.querySelectorAll('.um').length
      document.querySelector('[aria-label=Enviar]').click()
      // Pi kept the message before the provider refused it: it stays in the conversation and the draft is not given back.
      if (!await until(() => document.querySelector('.exec-status[data-phase=error] [aria-label=Reintentar]'))) return 'a kept message must offer a retry'
      if (box.value !== '' || document.querySelector('.atts [aria-label="Quitar conservar.txt"]')) return 'a kept message must not come back to the composer'
      window.usersKept = usersBefore + 1
      if (document.querySelectorAll('.um').length !== usersBefore + 1) return 'the kept message must be shown once'
      return true
    })()`)
    assert.equal(rejectedAndRestored, true)
    fail = undefined
    const retriedTurn = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          if (predicate()) return true
          await new Promise(resolve => setTimeout(resolve, 30))
        }
        return false
      }
      document.querySelector('.exec-status [aria-label=Reintentar]').click()
      if (!await until(() => !document.querySelector('.exec-status') && document.querySelector('.am .md'))) return 'the retry did not answer'
      if (document.querySelectorAll('.um').length !== window.usersKept) return 'the retry added the message again'
      // The next checks start from a composer holding a draft with its file, as before.
      const box = document.querySelector('textarea[aria-label=Mensaje]')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Borrador que debe conservarse')
      box.dispatchEvent(new Event('input', { bubbles: true }))
      const files = new DataTransfer()
      files.items.add(new File(['texto elegido'], 'conservar.txt', { type: 'text/plain' }))
      box.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }))
      return await until(() => document.querySelector('.atts [aria-label="Quitar conservar.txt"]')) || 'the draft could not be restored for the next checks'
    })()`)
    assert.equal(retriedTurn, true)
    const pastedText = Array.from({ length: 80 }, (_, i) => 'línea ' + (i + 1) + '\t<b>&amp; "comillas"</b> `código` \\ ✓').join('\n') + '\n\n  final con espacios  '
    const previews = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          const result = predicate()
          if (result) return result
          await new Promise(resolve => setTimeout(resolve, 30))
        }
      }
      const box = document.querySelector('textarea[aria-label=Mensaje]')
      const draft = box.value
      const dialog = () => document.querySelector('.modal.ap[role=dialog]')
      const paste = text => {
        const data = new DataTransfer()
        data.setData('text/plain', text)
        const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
        box.dispatchEvent(event)
        return event
      }
      const card = name => document.querySelector('.atts .att.doc[title="' + name + '"]')
      if (!card('conservar.txt')?.textContent.includes('1 línea')) return 'composer card lacks its line count'
      if (card('conservar.txt').querySelector('.doc-ico b')?.textContent !== 'TXT') return 'card lacks its file type'

      // Vista previa desde el Composer: abrir, leer y cerrar con Escape sin tocar el borrador.
      const opener = card('conservar.txt').querySelector('.att-open')
      opener.click()
      if (!await until(() => dialog()?.querySelector('pre')?.textContent === 'texto elegido')) return 'composer document preview missing'
      if (dialog().querySelector('h2').textContent !== 'conservar.txt' || !dialog().textContent.includes('1 línea')) return 'preview header incomplete'
      if (!dialog().contains(document.activeElement)) return 'focus did not move into the preview'
      if (!box.closest('.maincol').inert) return 'background remained available to keyboard and assistive technology'
      box.focus()
      if (document.activeElement === box) return 'focus escaped the modal'
      const tabbable = [...dialog().querySelectorAll('button')]
      tabbable.at(-1).focus()
      dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      if (!await until(() => !dialog())) return 'Escape did not close the preview'
      if (box.closest('.maincol').inert) return 'background remained inert after closing'
      if (document.activeElement !== opener) return 'focus did not return to the card'
      if (box.value !== draft || !card('conservar.txt')) return 'opening a preview changed the draft'

      // Textos cortos se pegan normalmente; los extensos se convierten en «Texto pegado.txt».
      if (paste('texto corto').defaultPrevented) return 'short paste was intercepted'
      const long = paste(${JSON.stringify(pastedText)})
      if (!long.defaultPrevented) return 'long paste was not converted'
      if (!await until(() => card('Texto pegado.txt'))) return 'pasted text card missing'
      if (!card('Texto pegado.txt').textContent.includes('82 líneas') || card('Texto pegado.txt').querySelector('.att-nm').textContent !== 'Texto pegado') return 'pasted card content'
      if (box.value !== draft) return 'pasting replaced the written text'
      card('Texto pegado.txt').querySelector('.att-open').click()
      if (!await until(() => dialog()?.querySelector('pre'))) return 'pasted text preview missing'
      if (dialog().querySelector('pre').textContent !== ${JSON.stringify(pastedText)}) return 'pasted text changed'
      document.querySelector('.ap-overlay').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      if (!await until(() => !dialog())) return 'clicking outside did not close the preview'

      // Quitar no abre la vista previa; el límite de tamaño deja el texto en el mensaje.
      const extra = paste(${JSON.stringify(pastedText)})
      if (!extra.defaultPrevented || !await until(() => document.querySelectorAll('.atts .att.doc').length === 3)) return 'second paste'
      document.querySelectorAll('.atts .att.doc')[2].querySelector('.att-x').click()
      await new Promise(resolve => setTimeout(resolve, 100))
      if (dialog() || document.querySelectorAll('.atts .att.doc').length !== 2) return 'remove opened a preview or removed the wrong file'
      if (paste('x'.repeat(70 * 1024)).defaultPrevented) return 'oversized paste was swallowed instead of pasted'
      if (!await until(() => document.body.innerText.includes('Lo pegué en el mensaje'))) return 'oversized paste lacks an explanation'

      // Markdown: renderizado con el renderizador existente y texto original disponible.
      const notes = new DataTransfer()
      notes.items.add(new File(['# Título\\n\\n- **uno**\\n<img src="https://ejemplo.invalid/x.png">'], 'guia.md', { type: 'text/markdown' }))
      box.dispatchEvent(new DragEvent('drop', { dataTransfer: notes, bubbles: true, cancelable: true }))
      if (!await until(() => card('guia.md')?.textContent.includes('4 líneas'))) return 'markdown card missing'
      card('guia.md').querySelector('.att-open').click()
      if (!await until(() => dialog()?.querySelector('.md h1')?.textContent === 'Título')) return 'markdown preview not rendered'
      if (dialog().querySelector('img')) return 'markdown preview loaded an image'
      ;[...dialog().querySelectorAll('.ap-seg button')].find(button => button.textContent === 'Texto original').click()
      if (!await until(() => dialog().querySelector('pre')?.textContent.startsWith('# Título'))) return 'markdown source missing'
      dialog().querySelector('[aria-label=Cerrar]').click()
      if (!await until(() => !dialog())) return 'close button did not close'
      card('guia.md').querySelector('.att-x').click()

      // Vista previa de imágenes del historial: navegación y zoom.
      const thumb = document.querySelector('.um-atts .um-img')
      thumb.click()
      if (!await until(() => dialog()?.querySelector('.ap-stage img')?.naturalWidth)) return 'image preview missing'
      if (dialog().querySelector('h2').textContent !== 'selector.png' || !dialog().textContent.includes('1 de 3')) return 'image header'
      if (!dialog().textContent.includes('Copia del historial') || !dialog().textContent.includes('puede estar redimensionada')) return 'history image implied an exact original'
      dialog().querySelector('.ap-stage').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true }))
      if (!dialog().textContent.includes('1 de 3')) return 'modified navigation changed the image'
      dialog().querySelector('.ap-stage').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      if (!await until(() => dialog().querySelector('h2').textContent === 'portapapeles.png' && dialog().textContent.includes('2 de 3'))) return 'image navigation'
      dialog().querySelector('[aria-label="Imagen siguiente"]').click()
      if (!await until(() => dialog().textContent.includes('3 de 3'))) return 'next button'
      dialog().querySelector('[aria-label=Acercar]').click()
      if (!await until(() => /\\d+ %/.test(dialog().querySelector('.ap-pct').textContent))) return 'zoom did not change'
      dialog().querySelector('.ap-pct').click()
      if (!await until(() => dialog().querySelector('.ap-pct').textContent === 'Ajustar')) return 'fit did not restore'
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      if (!await until(() => !dialog())) return 'Escape did not close the image preview'

      // Documento del historial, desde el contenido persistido, y copia guardada.
      document.querySelector('.um-atts .att.doc[title="notas.txt"] .att-open').click()
      if (!await until(() => dialog()?.querySelector('pre')?.textContent === 'archivo de prueba')) return 'history document preview'
      if (!dialog().textContent.includes('Copia del historial en UTF-8')) return 'history text did not identify the saved representation'
      dialog().querySelector('[aria-label="Guardar una copia"]').click()
      if (!await until(() => dialog()?.querySelector('[role=status]')?.textContent === 'Copia guardada')) return 'copy was not announced'
      dialog().querySelector('[aria-label=Cerrar]').click()
      if (box.value !== draft || document.querySelectorAll('.atts .att.doc').length !== 2) return 'previews changed the draft'
      return true
    })()`)
    assert.equal(previews, true)
    assert.equal(saveDialogs, 1)
    assert.equal(await readFile(path.join(profile, 'copia-notas.txt'), 'utf8'), 'archivo de prueba')
    const motionPreview = window.webContents.debugger
    motionPreview.attach('1.3')
    await motionPreview.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    assert.equal(await window.webContents.executeJavaScript(`(async () => {
      document.querySelector('.atts .att.doc .att-open').click()
      await new Promise(resolve => setTimeout(resolve, 50))
      const animation = getComputedStyle(document.querySelector('.modal.ap')).animationName
      document.querySelector('.ap [aria-label=Cerrar]').click()
      return animation
    })()`), 'none')
    motionPreview.detach()
    // Envío del texto pegado por el mismo sistema de adjuntos y vista previa después del envío.
    const pastedSend = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          const result = predicate()
          if (result) return result
          await new Promise(resolve => setTimeout(resolve, 30))
        }
      }
      document.querySelector('[aria-label=Enviar]').click()
      if (!await until(() => document.querySelector('[aria-label=Reintentar]') && !document.querySelector('.act-line, .atts'))) return 'pasted text was not sent'
      const sent = [...document.querySelectorAll('.um-group')].at(-1)
      if (sent.querySelector('.um').textContent !== 'Borrador que debe conservarse') return 'sent bubble'
      sent.querySelector('.att.doc[title="Texto pegado.txt"] .att-open').click()
      if (!await until(() => document.querySelector('.modal.ap pre')?.textContent === ${JSON.stringify(pastedText)})) return 'sent pasted preview'
      document.querySelector('.ap [aria-label=Cerrar]').click()
      return true
    })()`)
    assert.equal(pastedSend, true)
    assert(JSON.stringify(requests.at(-1)?.body.messages).includes(JSON.stringify(
      'Borrador que debe conservarse\n\n<file name="conservar.txt">\ntexto elegido\n</file>\n\n<file name="Texto pegado.txt">\n' + pastedText + '\n</file>').slice(1, -1)))
    const saved = repo.ui()
    assert(!JSON.stringify(saved).includes('UI Chat fixture'))
    const persisted = saved.convs as { runtime: string; msgs: unknown[] }[]
    assert.deepEqual(persisted.find(conv => conv.runtime === 'pi')?.msgs, [])
    assert(!(await readFile(path.join(profile, 'cas.sqlite'))).includes(Buffer.from(fixtureKey)))
    await window.loadFile(path.resolve('dist/index.html'))
    const beforeOversized = requests.length
    const reopened = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          const result = predicate()
          if (result) return result
          await new Promise(resolve => setTimeout(resolve, 30))
        }
      }
      const conversation = await until(() => document.querySelector('.sidebar .item'))
      if (!conversation) return 'persisted conversation missing'
      conversation.click()
      const message = await until(() => document.querySelector('.um-atts img[alt="selector.png"]')?.closest('.um-group'))
      if (!message || message.querySelectorAll('img').length !== 3) return 'persisted images missing'
      if (!message.querySelector('.att.doc[title="notas.txt"]')) return 'persisted document missing'
      if (message.textContent.includes('archivo de prueba')) return 'document body was duplicated into the visible prompt'
      const pasted = await until(() => document.querySelector('.um-atts .att.doc[title="Texto pegado.txt"] .att-open'))
      if (!pasted) return 'persisted pasted text missing'
      pasted.click()
      if (!await until(() => document.querySelector('.modal.ap pre')?.textContent === ${JSON.stringify(pastedText)})) return 'persisted pasted text preview'
      document.querySelector('.ap [aria-label=Cerrar]').click()
      if (!await until(() => !document.querySelector('.modal.ap'))) return 'preview did not close'
      const box = document.querySelector('textarea[aria-label=Mensaje]')
      const text = 'x'.repeat(100_001)
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      if (!box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))) return 'oversized paste was swallowed'
      // Synthetic clipboard events have no native insertion, so apply the browser's default.
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, text)
      box.dispatchEvent(new Event('input', { bubbles: true }))
      const submit = await until(() => document.querySelector('[aria-label=Enviar]'))
      submit?.click()
      if (!await until(() => document.body.innerText.includes('El mensaje supera el límite de 100.000 caracteres'))) return 'missing message size explanation'
      if (box.value !== text || document.querySelector('.act-line')) return 'oversized draft was cleared or submitted'
      return true
    })()`)
    assert.equal(reopened, true)
    assert.equal(requests.length, beforeOversized)
    console.log('Comprobando selector y editores de entorno en Electron…')
    const environmentFlow = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          const result = predicate()
          if (result) return result
          await new Promise(resolve => setTimeout(resolve, 30))
        }
      }
      document.querySelector('[data-tip=Code]').click()
      const selector = await until(() => document.querySelector('.selrow .sel'))
      if (!selector) return 'missing environment selector'
      if (selector.textContent !== 'Empezar desde cero') return 'incorrect empty environment label'
      selector.click()
      const environments = await until(() => [...document.querySelectorAll('.menu .mi')].find(button => button.textContent === 'Entornos'))
      if (!environments) return 'missing environments menu'
      const scratch = [...document.querySelectorAll('.menu .mi')].find(button => button.textContent === 'Empezar desde cero')
      if (!scratch?.querySelector('.chk')) return 'missing check for empty environment'
      if (selector.querySelector('svg path')?.getAttribute('d') !== scratch.querySelector('svg path')?.getAttribute('d')) return 'incorrect empty environment icon'
      if ([...document.querySelectorAll('.menu .mi')].some(button => button.textContent === 'web-app')) return 'demo environment offered'
      environments.click()
      const create = await until(() => [...document.querySelectorAll('.msub .mi')].find(button => button.textContent.includes('Nuevo entorno')))
      create?.click()
      const input = await until(() => document.querySelector('.env-new .ee-name input'))
      if (!input) return 'missing new environment editor'
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Entorno de prueba')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('.env-new .ee-add').click()
      const folder = await until(() => document.querySelector('.ee-pop [role=option]'))
      if (!folder) return 'missing previously trusted folder'
      folder.click()
      if (!await until(() => document.querySelector('.env-new .ee-folder'))) return 'folder not linked'
      const save = [...document.querySelectorAll('.env-new button')].find(button => button.textContent === 'Crear entorno')
      save.click()
      if (!await until(() => selector.textContent.includes('Entorno de prueba'))) return 'selection not updated'
      selector.click()
      const search = await until(() => document.querySelector('.menu .msearch input'))
      if (!search) return 'missing search after creating environment'
      const scratchAfterCreate = [...document.querySelectorAll('.menu .mi')].find(button => button.textContent === 'Empezar desde cero')
      if (!scratchAfterCreate || scratchAfterCreate.querySelector('.chk')) return 'empty environment incorrectly checked'
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Entorno de prueba')
      search.dispatchEvent(new Event('input', { bubbles: true }))
      const star = await until(() => document.querySelector('.menu [aria-label="Fijar Entorno de prueba"]'))
      if (!star) return 'search did not return saved environment'
      star.click()
      if (!await until(() => document.querySelector('.menu [aria-label="Desfijar Entorno de prueba"]'))) return 'favorite not reflected'
      const gear = document.querySelector('.menu [aria-label="Editar entorno Entorno de prueba"]')
      gear?.click()
      const edit = await until(() => document.querySelector('[aria-label="Editar entorno"]'))
      if (!edit?.querySelector('.ee-folder')) return 'editor lost linked folder'
      const cancel = [...edit.querySelectorAll('button')].find(button => button.textContent === 'Cancelar')
      if (!cancel) return 'missing cancel action'
      cancel.click()
      for (let i = 0; i < 100; i++) {
        const persisted = await desktop.persist({ action: 'load' })
        if (persisted.state?.defaults?.env === 'Entorno de prueba' && persisted.state?.prefs?.envPins?.includes('Entorno de prueba')) return true
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return 'environment selection not persisted'
    })().catch(error => 'environment flow: ' + error.stack)`)
    assert.equal(environmentFlow, true)
    console.log('Comprobando restauración del entorno…')
    assert.equal(folderPrompts, 2, 'Reusing an authorized folder does not prompt again')
    await window.loadFile(path.resolve('dist/index.html'))
    const restoredEnvironment = await window.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 100; i++) {
        if (document.querySelector('.selrow .sel')?.textContent.includes('Entorno de prueba')) return true
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return false
    })()`)
    assert.equal(restoredEnvironment, true)
    const revocation = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => {
        for (let i = 0; i < 100; i++) {
          const result = predicate()
          if (result) return result
          await new Promise(resolve => setTimeout(resolve, 30))
        }
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))
      const nav = await until(() => Array.from(document.querySelectorAll('.snav .row')).find(button => button.textContent === 'Code'))
      if (!nav) return 'missing global folder settings'
      nav.click()
      const row = await until(() => document.querySelector('[data-folder-id]'))
      if (!row) return 'missing folder in Code settings'
      const id = row.dataset.folderId
      if (row.textContent.includes('Autorizar ejecución local') || row.textContent.includes('Sin autorización de ejecución')) return 'unexpected separate authorization'
      const trustedExecution = await desktop.environment({ action: 'inspect', execution: { environmentId: 'local', folderId: id, mode: 'local-trusted' } })
      if (!trustedExecution.inspection?.folder?.localExecutionAuthorized) return 'existing folder trust did not authorize local execution'
      const pin = row.querySelector('.cs-pin')
      if (!pin || pin.disabled) return 'folder pin unavailable'
      pin.click()
      if (!await until(() => pin.getAttribute('aria-pressed') === 'true' && row.textContent.includes('Fijado') && !pin.disabled)) return 'folder pin not reflected'
      pin.click()
      if (!await until(() => pin.getAttribute('aria-pressed') === 'false' && !row.textContent.includes('Fijado') && !pin.disabled)) return 'folder unpin not reflected'
      const registry = await desktop.environment({ action: 'folder-registry' })
      if (!registry.folderRegistry?.find(item => item.folderId === id)?.workspaces.some(item => item.name === 'Entorno de prueba')) return 'missing linked workspace'
      const theme = document.documentElement.dataset.theme
      document.documentElement.dataset.theme = 'dark'
      const revokeReply = await desktop.environment({ action: 'revoke-folder', folderId: id })
      if (!revokeReply.revoked) return 'central revocation failed'
      const revokedExecution = await desktop.environment({ action: 'inspect', execution: { environmentId: 'local', folderId: id, mode: 'local-trusted' } })
      if (revokedExecution.inspection?.folder?.localExecutionAuthorized) return 'execution grant survived revocation'
      const linkedPath = row.querySelector('.tx small').textContent
      document.documentElement.dataset.theme = theme
      document.querySelector('.setm .hd [aria-label=Cerrar]').click()
      const selector = await until(() => document.querySelector('.selrow .sel'))
      if (!await until(() => selector.querySelector('[data-folder-warning]')?.title.includes('Confianza revocada'))) return 'selected environment did not show revocation warning'
      selector.click()
      const scratch = await until(() => Array.from(document.querySelectorAll('.menu .mi')).find(item => item.textContent === 'Empezar desde cero'))
      scratch.click()
      if (!await until(() => selector.textContent === 'Empezar desde cero' && !selector.querySelector('[data-folder-warning]'))) return 'warning persisted after changing selection'
      selector.click()
      const chooseEnvironment = await until(() => Array.from(document.querySelectorAll('.menu .mi')).find(item => item.textContent === 'Entorno de prueba'))
      chooseEnvironment.click()
      const selectedTrust = await until(() => document.querySelector('dialog.folder-trust[open]'))
      if (!selectedTrust) return 'selecting a revoked environment did not require trust'
      Array.from(selectedTrust.querySelectorAll('button')).find(item => item.textContent === 'Confiar').click()
      if (!await until(() => selector.textContent.includes('Entorno de prueba') && !selector.querySelector('[data-folder-warning]'))) return 'environment selection not restored'
      await desktop.environment({ action: 'revoke-folder', folderId: id })
      if (!await until(() => selector.querySelector('[data-folder-warning]')?.title.includes('Confianza revocada'))) return 'warning missing after revocation'
      selector.click()
      const edit = await until(() => document.querySelector('.menu [aria-label="Editar entorno Entorno de prueba"]'))
      edit.click()
      const folderRow = await until(() => document.querySelector('.env-edit .ee-folder'))
      if (!await until(() => folderRow?.textContent.includes('Confianza revocada'))) return 'editor did not display revoked trust'
      if (folderRow.querySelector('.ee-fs')?.textContent !== linkedPath) return 'editor did not retain folder path'
      const restore = () => Array.from(folderRow.querySelectorAll('button')).find(item => item.textContent === 'Volver a confiar')
      restore().click()
      const prompt = await until(() => document.querySelector('dialog.folder-trust[open]'))
      if (!prompt || !prompt.textContent.includes('No es un sandbox') || !prompt.textContent.includes('¿Confiás en esta carpeta?')) return 'missing single trust confirmation and execution scope warning'
      Array.from(prompt.querySelectorAll('button')).find(item => item.textContent === 'Cancelar').click()
      if (!await until(() => !document.querySelector('dialog.folder-trust') && restore() && !restore().disabled)) return 'cancellation did not leave restore available'
      if (!folderRow.textContent.includes('Confianza revocada') || !selector.querySelector('[data-folder-warning]')) return 'cancel unexpectedly changed trust'
      restore().click()
      const secondPrompt = await until(() => document.querySelector('dialog.folder-trust[open]'))
      const trust = Array.from(secondPrompt.querySelectorAll('button')).find(item => item.textContent === 'Confiar')
      trust.click()
      if (!await until(() => folderRow.querySelector('.ee-status')?.textContent === 'Confiable' && !selector.querySelector('[data-folder-warning]'))) return 'editor or selected environment did not refresh after reauthorization'
      if (folderRow.querySelector('.ee-fs')?.textContent !== linkedPath || restore()) return 'editor lost link or retained pending action'
      const editorCancel = Array.from(document.querySelectorAll('.env-edit button')).find(item => item.textContent === 'Cancelar')
      editorCancel.click()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))
      const globalNav = await until(() => Array.from(document.querySelectorAll('.snav .row')).find(item => item.textContent === 'Code'))
      globalNav.click()
      const restoredRow = await until(() => document.querySelector('[data-folder-id="' + id + '"]'))
      if (!restoredRow) return 'global registry did not reflect editor recovery'
      const remove = Array.from(restoredRow.querySelectorAll('button')).find(item => item.textContent === 'Quitar')
      if (!remove || remove.disabled) return 'folder removal unavailable'
      remove.click()
      if (!await until(() => !document.querySelector('[data-folder-id="' + id + '"]'))) return 'removed folder remained visible'
      if (document.querySelector('dialog.folder-trust[open]') || document.querySelector('[role=alertdialog]')) return 'unexpected removal confirmation'
      const removed = await desktop.environment({ action: 'folder-registry' })
      const removedFolder = removed.folderRegistry?.find(item => item.folderId === id)
      if (!removedFolder?.removed || removedFolder.status.trust !== 'granted' || !removedFolder.workspaces.some(item => item.name === 'Entorno de prueba')) return 'remove changed trust or links'
      const workspaces = await desktop.environment({ action: 'workspaces' })
      if (workspaces.workspaceState?.workspaces.find(item => item.name === 'Entorno de prueba')?.folders.length !== 1 || workspaces.workspaceState?.selection.env !== 'Entorno de prueba') return 'remove changed workspace or selection'
      const add = Array.from(document.querySelectorAll('.cs-folders button')).find(item => item.textContent === 'Agregar carpeta')
      add.click()
      if (!await until(() => document.querySelector('[data-folder-id="' + id + '"]'))) return 're-added folder not visible'
      if (document.querySelector('dialog.folder-trust[open]')) return 'registering from settings requested trust'
      const after = await desktop.environment({ action: 'inspect', execution: { environmentId: 'local', folderId: id } })
      const finalRegistry = await desktop.environment({ action: 'folder-registry' })
      return after.inspection?.folder?.trust === 'granted' && finalRegistry.folderRegistry?.find(item => item.folderId === id)?.workspaces.some(item => item.name === 'Entorno de prueba') === true
    })().catch(error => 'revocation flow: ' + error.stack)`)
    assert.equal(revocation, true)
    assert.equal(folderPrompts, 5)
    const secondFolderPath = path.join(profile, 'segunda-carpeta')
    await mkdir(secondFolderPath)
    const registeredSecond = await folderRegistry.register(async () => secondFolderPath)
    assert('folder' in registeredSecond)
    const secondFolderId = registeredSecond.folder.selection.folderId
    const multiple = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i = 0; i < 100; i++) { const result = predicate(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 30)) } }
      document.querySelector('.setm .hd [aria-label=Cerrar]').click()
      const selector = await until(() => document.querySelector('.selrow .sel'))
      selector.click()
      const scratch = await until(() => Array.from(document.querySelectorAll('.menu .mi')).find(item => item.textContent === 'Empezar desde cero'))
      scratch.click()
      if (!await until(() => selector.textContent === 'Empezar desde cero')) return 'clear selection failed'
      selector.click()
      const first = await until(() => Array.from(document.querySelectorAll('.menu .mi')).find(item => item.textContent === ${JSON.stringify(path.basename(profile))}))
      if (!first) return 'first folder not listed'
      first.click()
      if (!await until(() => selector.textContent.includes(${JSON.stringify(path.basename(profile))}))) return 'first folder not selected'
      selector.click()
      const rootMenu = await until(() => document.querySelector('.menu.code-selector-menu'))
      const labels = Array.from(rootMenu.querySelectorAll('.mi')).map(item => item.querySelector('.txt')?.textContent)
      if (!rootMenu.textContent.includes('Recientes') || labels.indexOf('Carpetas') >= labels.indexOf('Repositorios') || labels.indexOf('Repositorios') >= labels.indexOf('Entornos') || labels.at(-1) !== 'Abrir una carpeta') return 'context menu structure changed'
      Array.from(rootMenu.querySelectorAll('.mi')).find(item => item.textContent === 'Carpetas').click()
      const second = await until(() => Array.from(document.querySelectorAll('.msub .mi-row')).find(item => item.textContent.includes('segunda-carpeta')))
      if (!second) return 'untrusted folder missing from selector'
      second.querySelector('[aria-label="Agregar a esta sesión"]').click()
      const prompt = await until(() => document.querySelector('dialog.folder-trust[open]'))
      if (!prompt) return 'missing trust for second folder'
      Array.from(prompt.querySelectorAll('button')).find(item => item.textContent === 'Confiar').click()
      if (!await until(() => selector.textContent.includes('2 carpetas'))) return 'multiple selection label not updated'
      const selected = await desktop.environment({ action: 'workspaces' })
      if (selected.workspaceState?.selection.folderIds?.length !== 2 || !selected.workspaceState.selection.folderIds.includes(${JSON.stringify(secondFolderId)})) return 'multiple selection was not persisted'
      selector.click()
      const row = await until(() => Array.from(document.querySelectorAll('.menu .mi-row')).find(item => item.textContent.includes('segunda-carpeta')))
      row.querySelector('[aria-label="Quitar de esta sesión"]').click()
      if (!await until(() => selector.textContent.includes(${JSON.stringify(path.basename(profile))}) && !selector.textContent.includes('2 carpetas'))) return 'removing a session folder failed'
      const trust = await desktop.environment({ action: 'inspect', execution: { environmentId: 'local', folderId: ${JSON.stringify(secondFolderId)} } })
      return trust.inspection?.folder?.trust === 'granted'
    })().catch(error => 'multiple: ' + error.stack)`)
    assert.equal(multiple, true)
    assert.equal(folderPrompts, 6)
    const locationMenu = await window.webContents.executeJavaScript(`(async () => {
      const selector = document.querySelector('.code-selectors > .sel:nth-child(2)')
      selector.click()
      await new Promise(resolve => setTimeout(resolve, 80))
      const menu = document.querySelector('.menu.code-selector-menu')
      const labels = Array.from(menu.querySelectorAll('.mi')).map(item => item.querySelector('.txt')?.textContent)
      const check = menu.querySelector('.mi .chk')?.closest('.mi')?.querySelector('.txt')?.textContent
      const rows = Array.from(menu.querySelectorAll('.mi'))
      const worktree = rows.find(item => item.querySelector('.txt')?.textContent.startsWith('Worktree'))
      const branch = rows.find(item => item.querySelector('.txt')?.textContent === 'Rama')
      // Worktree is a top-level toggle below Rama (E4.4.4). Rama stays disabled until Worktree is on; a folder that is not a usable repository explains why in the row.
      const fixed = labels.slice(0, 5).join('|') === 'Local|Nube|Agregar conexi\u00f3n SSH|Otras m\u00e1quinas|Rama'
      const order = rows.indexOf(branch) < rows.indexOf(worktree) && !!worktree.querySelector('.tg') && branch.disabled
      window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true}))
      return fixed && order && check === 'Local'
    })()`)
    assert.equal(locationMenu, true)
    // Existing conversation controls must affect that conversation, not the global Code defaults.
    pickedFolder = secondFolderPath
    const conversationSelection = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i = 0; i < 100; i++) { const result = predicate(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 30)) } }
      const before = (await desktop.environment({ action: 'workspaces' })).workspaceState.selection
      const box = document.querySelector('textarea[aria-label=Mensaje]')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Fixture de selección')
      box.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('[aria-label=Enviar]').click()
      if (!await until(() => document.querySelector('.reply .foot'))) return 'conversation not opened'
      document.querySelector('.reply [data-tip=Adjuntar]').click()
      const add = await until(() => Array.from(document.querySelectorAll('.menu .mi')).find(item => item.textContent === 'Agregar carpeta'))
      if (!add) return 'missing existing conversation folder action'
      add.click()
      if (!await until(() => document.querySelector('.reply .foot')?.textContent.includes('2 carpetas'))) return 'conversation scope not updated'
      const after = (await desktop.environment({ action: 'workspaces' })).workspaceState.selection
      if (JSON.stringify(before) !== JSON.stringify(after)) return 'conversation changed global defaults'
      if (document.querySelector('[aria-label=Detener]')) document.querySelector('[aria-label=Detener]').click()
      document.querySelector('[data-tip=Code]').click()
      return true
    })().catch(error => String(error.stack))`)
    assert.equal(conversationSelection, true)
    assert.equal(folderPrompts, 6)
    // The sidebar group's "+" starts a new Code session that keeps the group's folders without selecting them again.
    const groupStart = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i = 0; i < 100; i++) { const result = predicate(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 30)) } }
      const before = (await desktop.environment({ action: 'workspaces' })).workspaceState.selection
      const add = await until(() => document.querySelector('.sec.grp [aria-label^="Nueva sesión en"]'))
      if (!add) return 'missing group new-session button'
      if (!document.querySelector('.sec.grp [aria-label^="Opciones de"]')) return 'missing group options button'
      add.click()
      if (!await until(() => document.querySelector('.ctx')?.textContent === 'Nueva sesión' && document.activeElement?.matches('textarea[aria-label=Mensaje]'))) return 'home not opened'
      let after = before
      for (let i = 0; i < 100 && !after.folderIds; i++) { await new Promise(resolve => setTimeout(resolve, 30)); after = (await desktop.environment({ action: 'workspaces' })).workspaceState.selection }
      return JSON.stringify({ before: before.folderIds?.length ?? 1, after: after.folderIds?.length ?? 1 })
    })().catch(error => String(error.stack))`)
    assert.equal(groupStart, '{"before":1,"after":2}')
    assert.equal(folderPrompts, 6)
    // Real Git in the real renderer: the activity panel, footer branch and Changes panel work on a repository, and the app never goes blank.
    const gitRepo = await mkdtemp(path.join(temp, 'cas-chat-gitrepo-'))
    const gitRun = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: gitRepo, stdio: 'ignore',
      env: { ...process.env, GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@example.invalid' } })
    gitRun('init', '-q', '-b', 'feat/probe'); await writeFile(path.join(gitRepo, 'tracked.txt'), 'uno\n'); gitRun('add', '.'); gitRun('commit', '-q', '-m', 'inicio')
    gitRun('remote', 'add', 'origin', 'git@github.com:acme/probe.git')
    await writeFile(path.join(gitRepo, 'tracked.txt'), 'uno\ndos\n')
    const gitFolder = await folderRegistry.register(async () => gitRepo)
    assert('folder' in gitFolder)
    assert('folder' in await folderRegistry.reauthorize(gitFolder.folder.selection.folderId, async () => true))
    const gitName = path.basename(gitRepo)
    const gitUi = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i = 0; i < 150; i++) { const result = predicate(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 30)) } }
      const alive = () => !!document.querySelector('.tb') && !!document.querySelector('#root')?.children.length
      const selector = await until(() => document.querySelector('.selrow .sel'))
      selector.click()
      const scratch = await until(() => Array.from(document.querySelectorAll('.menu .mi')).find(item => item.textContent === 'Empezar desde cero'))
      scratch.click()
      if (!await until(() => selector.textContent === 'Empezar desde cero')) return 'clear selection failed'
      selector.click()
      const folder = await until(() => Array.from(document.querySelectorAll('.menu .mi')).find(item => item.textContent === ${JSON.stringify(gitName)}))
      if (!folder) return 'repository folder not listed'
      folder.click()
      if (!await until(() => selector.textContent.includes(${JSON.stringify(gitName)}))) return 'repository folder not selected'
      const box = document.querySelector('textarea[aria-label=Mensaje]')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Fixture de Git')
      box.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('[aria-label=Enviar]').click()
      if (!await until(() => document.querySelector('.reply .foot'))) return 'conversation not opened'
      if (document.querySelector('[aria-label=Detener]')) document.querySelector('[aria-label=Detener]').click()
      if (!await until(() => document.querySelector('.reply .foot .fsel')?.parentElement?.textContent.includes('feat/probe'))) return 'footer branch missing: ' + document.querySelector('.reply .foot')?.textContent
      // Folder menu of the footer (Local session, no worktree): exact options and order; GitHub shows up because the repository has a GitHub remote; no «Abrir en» here.
      const menuRows = () => Array.from(document.querySelectorAll('.menu .mi, .menu .msep')).map(item => item.classList.contains('msep') ? '|' : item.querySelector('.txt')?.textContent)
      document.querySelector('.reply .foot .fsel').click()
      const footerRows = await until(() => { const rows = menuRows(); return rows.includes('Abrir repositorio en GitHub') ? rows : undefined })
      if (!footerRows) return 'footer folder menu lacks the GitHub item: ' + menuRows().join(',')
      if (footerRows.join(',') !== 'Mostrar en el Explorador,Abrir repositorio en GitHub,|,Copiar ruta,Cambiar carpeta…,Agregar carpeta…,|,Abrir en el panel de terminal') return 'footer folder menu: ' + footerRows.join(',')
      if (document.querySelector('.menu .mi:disabled')?.textContent !== 'Abrir en el panel de terminal' || document.querySelectorAll('.menu .mi:disabled').length !== 1) return 'footer folder menu disabled items'
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      // The activity panel opens and closes without blanking the application.
      const toggle = document.querySelector('[aria-label="Panel de actividad"]')
      for (let round = 0; round < 3; round++) {
        toggle.click()
        const panel = await until(() => document.querySelector('.act'))
        if (!panel || !alive()) return 'activity panel failed to open (round ' + round + ')'
        if (!await until(() => document.querySelector('.act')?.textContent.includes('feat/probe'))) return 'activity branch missing'
        toggle.click()
        if (!await until(() => !document.querySelector('.act')) || !alive()) return 'activity panel failed to close'
      }
      toggle.click(); await until(() => document.querySelector('.act'))
      // The activity panel's folder row shares the actions and adds «Abrir en» (disabled until it is implemented).
      document.querySelector('.act .actrow.pick').click()
      const activityRows = await until(() => { const rows = menuRows(); return rows.includes('Abrir repositorio en GitHub') ? rows : undefined })
      if (!activityRows || activityRows.join(',') !== 'Mostrar en el Explorador,Abrir repositorio en GitHub,|,Copiar ruta,Cambiar carpeta…,Agregar carpeta…,|,Abrir en el panel de terminal,|,Abrir en') return 'activity folder menu: ' + activityRows?.join(',')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      // The Changes panel shows the real working-tree difference.
      document.querySelector('[aria-label="Mostrar panel lateral"]').click()
      const changes = await until(() => Array.from(document.querySelectorAll('.pempty .lst button')).find(item => item.textContent.startsWith('Cambios')))
      if (!changes) return 'changes tab missing'
      changes.click()
      if (!await until(() => (document.querySelector('.pb')?.textContent ?? '').includes('tracked.txt') && document.querySelector('.pb')?.textContent.includes('+1 −0') && document.querySelector('.pb')?.textContent.includes('+dos'))) return 'changes panel lacks the real diff: ' + document.querySelector('.pb')?.textContent
      return alive() ? true : 'application went blank'
    })().catch(error => String(error.stack))`)
    assert.equal(gitUi, true)
    // A branch switched outside CAS (for example by PowerShell) reaches the footer and the activity panel.
    gitRun('checkout', '-q', '-b', 'feat/externa')
    assert.equal(await window.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 150; i++) {
        if (document.querySelector('.reply .foot')?.textContent.includes('feat/externa') && document.querySelector('.act')?.textContent.includes('feat/externa')) return true
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return document.querySelector('.reply .foot')?.textContent + ' | ' + document.querySelector('.act')?.textContent
    })()`), true)
    // Activity > Changes shows the real totals of the repository and follows external edits.
    const activityChanges = text => window.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 200; i++) {
        const section = Array.from(document.querySelectorAll('.act .asec')).find(item => item.querySelector('.ahd')?.textContent.startsWith('Cambios'))
        const body = section?.textContent ?? ''
        if (body.includes(${JSON.stringify(text)}) && body.includes(${JSON.stringify(path.basename(gitRepo))}) && section.querySelector('button.btn')?.disabled) return true
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return Array.from(document.querySelectorAll('.act .ahd')).map(item => item.textContent).join('|') + ' :: ' + (document.querySelector('.act')?.textContent ?? '')
    })()`)
    assert.equal(await activityChanges('+1 −0'), true)
    await writeFile(path.join(gitRepo, 'tracked.txt'), 'uno\ndos\ntres\ncuatro\n')
    assert.equal(await activityChanges('+3 −0'), true)
    await writeFile(path.join(gitRepo, 'tracked.txt'), 'dos\ntres\ncuatro\n')
    assert.equal(await activityChanges('+3 −1'), true)
    // With the activity panel left open, switching between a session with Git and one without must update the panel each time, in both directions.
    const switching = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i = 0; i < 150; i++) { const result = predicate(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 30)) } }
      const plainName = ${JSON.stringify(path.basename(profile))}, gitName = ${JSON.stringify(gitName)}
      document.querySelector('.sb-nav button[title="Ctrl+N"]').click()
      const selector = await until(() => document.querySelector('.selrow .sel'))
      selector.click()
      const scratch = await until(() => Array.from(document.querySelectorAll('.menu .mi')).find(item => item.textContent === 'Empezar desde cero'))
      scratch.click()
      if (!await until(() => selector.textContent === 'Empezar desde cero')) return 'clear selection failed'
      selector.click()
      const folder = await until(() => Array.from(document.querySelectorAll('.menu .mi')).find(item => item.textContent === plainName))
      if (!folder) return 'plain folder not listed'
      folder.click()
      if (!await until(() => selector.textContent.includes(plainName))) return 'plain folder not selected'
      const box = document.querySelector('textarea[aria-label=Mensaje]')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Fixture sin repositorio')
      box.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('[aria-label=Enviar]').click()
      if (!await until(() => document.querySelector('.reply .foot'))) return 'plain conversation not opened'
      if (document.querySelector('[aria-label=Detener]')) document.querySelector('[aria-label=Detener]').click()
      const open = async title => {
        const item = await until(() => Array.from(document.querySelectorAll('.sb-scroll .item')).find(entry => entry.querySelector('.t')?.textContent.includes(title)))
        if (!item) return 'missing session ' + title
        item.click()
      }
      const activity = () => document.querySelector('.act')?.textContent ?? ''
      const sessions = [['Fixture de Git', true], ['Fixture sin repositorio', false], ['Fixture de Git', true], ['Fixture sin repositorio', false]]
      for (const [title, withGit] of sessions) {
        if (!document.querySelector('.act') && !(document.querySelector('[aria-label="Panel de actividad"]').click(), await until(() => document.querySelector('.act')))) return 'activity panel closed'
        const failed = await open(title)
        if (failed) return failed
        const expected = withGit ? gitName : plainName
        const ok = await until(() => activity().includes(expected) && !activity().includes(withGit ? plainName + ' ·' : gitName + ' ·') && activity().includes('feat/externa') === withGit && activity().includes('Cambios') === withGit)
        if (!ok) return 'activity not updated for ' + title + ': ' + activity()
        if (!document.querySelector('.reply .foot .fsel') !== !withGit && withGit) return 'footer branch missing for ' + title
      }
      return true
    })().catch(error => String(error.stack))`)
    assert.equal(switching, true)
    // Width of the activity panel and the new-session screen: Crear hides the panel and its icon temporarily; the open/closed state comes back with the session.
    const newSession = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i = 0; i < 150; i++) { const result = predicate(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 30)) } }
      const panel = document.querySelector('.act')
      if (!panel) return 'activity panel not open'
      const width = Math.round(panel.getBoundingClientRect().width)
      if (width !== (panel.classList.contains('pop') ? 310 : 325)) return 'unexpected activity width ' + width
      document.querySelector('.sb-nav button[title="Ctrl+N"]').click()
      if (!await until(() => !document.querySelector('.act') && !document.querySelector('[aria-label="Panel de actividad"]'))) return 'activity panel or icon still visible on the new session screen'
      const item = await until(() => document.querySelector('.sb-scroll .item'))
      item.click()
      if (!await until(() => document.querySelector('[aria-label="Panel de actividad"]'))) return 'activity icon missing after opening a session'
      // The open/closed state is kept: the panel that was open comes back with the session.
      if (!await until(() => document.querySelector('.act'))) return 'activity panel state lost after returning'
      document.querySelector('[aria-label="Panel de actividad"]').click()
      if (!await until(() => !document.querySelector('.act'))) return 'activity panel did not close'
      document.querySelector('.sb-nav button[title="Ctrl+N"]').click()
      await until(() => !document.querySelector('[aria-label="Panel de actividad"]'))
      ;(await until(() => document.querySelector('.sb-scroll .item'))).click()
      if (!await until(() => document.querySelector('[aria-label="Panel de actividad"]'))) return 'activity icon missing after the second return'
      await new Promise(resolve => setTimeout(resolve, 200))
      if (document.querySelector('.act')) return 'closed activity panel reopened by itself'
      document.querySelector('[aria-label="Panel de actividad"]').click()
      return !!await until(() => document.querySelector('.act'))
    })().catch(error => String(error.stack))`)
    assert.equal(newSession, true)
    // E5.1.2: actual renderer, native Pi results, two active tasks and one indicator.
    fixtureCalls = [{ name: 'todo', args: { action: 'set', title: 'Fixture task list', items: [
      { text: 'First task', status: 'in_progress' }, { text: 'Second task', status: 'in_progress' }, { text: 'Third task', status: 'pending' },
    ] } }, { name: 'read', args: { path: 'tracked.txt' } }]
    hold = true
    const taskUI = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i = 0; i < 200; i++) { const value = predicate(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 30)) } }
      const session = await until(() => Array.from(document.querySelectorAll('.sb-scroll .item')).find(item => item.querySelector('.t')?.textContent.includes('Fixture de Git')))
      if (!session) return 'missing task fixture session'
      session.click()
      await until(() => document.querySelector('.reply .foot') && !document.querySelector('[aria-label=Detener]'))
      const box = document.querySelector('textarea[aria-label=Mensaje]')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Fixture TODO')
      box.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('[aria-label=Enviar]').click()
      if (!await until(() => document.querySelector('.tdl-t')?.textContent === 'Fixture task list' && document.querySelector('.act-line[data-phase=responding]'))) return 'missing live task list or text'
      const card = document.querySelector('.tdl')
      if (document.querySelectorAll('.act-line').length !== 1 || card.querySelectorAll('.tdl-ring').length !== 2) return 'duplicate activity or missing rings'
      const root = document.documentElement, original = root.dataset.theme
      const colors = []
      for (const theme of ['light', 'dark']) {
        root.dataset.theme = theme
        colors.push(getComputedStyle(card).color)
      }
      root.dataset.theme = original
      if (colors.join('|') !== 'rgb(102, 102, 102)|rgb(156, 156, 156)') return 'incorrect task colors: ' + colors
      document.querySelector('[aria-label=Detener]').click()
      if (!await until(() => !document.querySelector('.act-line') && document.querySelectorAll('.tdl-ring.still').length === 2)) return 'cancelled task list did not settle'
      return true
    })().catch(error => String(error.stack))`)
    hold = false
    assert.equal(taskUI, true)
    fixtureCalls = [{ name: 'todo', args: { action: 'set', title: 'Fixture task list', items: [
      { id: 1, text: 'First task', status: 'completed' }, { id: 2, text: 'Second task', status: 'completed' }, { id: 3, text: 'Third task', status: 'pending' },
    ] } }]
    const taskSuccess = await window.webContents.executeJavaScript(`(async () => {
      const box = document.querySelector('textarea[aria-label=Mensaje]')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Fixture TODO continue')
      box.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('[aria-label=Enviar]').click()
      for (let i = 0; i < 200; i++) {
        if (!document.querySelector('[aria-label=Detener], .act-line, .tdl') && document.querySelector('.am:last-child .md')?.textContent.includes('Hola')) return true
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return 'task list did not disappear after success'
    })().catch(error => String(error.stack))`)
    assert.equal(taskSuccess, true)
    gitChanges.stop(); gitReader.close()
    await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Panel de actividad"]')?.click(); document.querySelector('[data-tip=Code]')?.click()`)
    await rm(gitRepo, { recursive: true, force: true })
    // Project side panel: opening another project directly (search) while the panel is open must show that project, in both directions.
    const projectPanel = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i = 0; i < 150; i++) { const result = predicate(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 30)) } }
      const key = name => window.dispatchEvent(new KeyboardEvent('keydown', { key: name, ctrlKey: true, bubbles: true }))
      document.querySelector('[data-tip=Chat]').click()
      await new Promise(resolve => setTimeout(resolve, 400))
      const newProject = async name => {
        const list = await until(() => Array.from(document.querySelectorAll('.sb-nav .row')).find(item => item.textContent.includes('Proyectos')))
        list.click()
        const open = await until(() => Array.from(document.querySelectorAll('button.btn.dark')).find(item => item.textContent.includes('Nuevo proyecto')))
        if (!open) return 'new project button missing'
        open.click()
        const input = await until(() => document.querySelector('.modal[aria-label="Nuevo proyecto"] input'))
        if (!input) return 'new project form missing'
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, name)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        const submit = await until(() => Array.from(document.querySelectorAll('.modal button.btn.dark')).find(item => item.textContent === 'Crear proyecto' && !item.disabled))
        submit.click()
        if (!await until(() => !document.querySelector('.modal'))) return 'project not created'
      }
      const panel = () => document.querySelector('.panel.proj')
      const context = async () => {
        if (!panel()) key('.')
        const tab = await until(() => Array.from(panel()?.querySelectorAll('.ptab') ?? []).find(item => item.textContent.includes('Contexto')))
        if (!tab) return 'context tab missing'
        tab.click()
        await until(() => panel()?.querySelector('.cthd'))
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      const hasFile = () => (panel()?.textContent ?? '').includes('documento.pdf')
      const openProject = async name => {
        key('k')
        const input = await until(() => document.querySelector('.modal.search input'))
        if (!input) return 'search input missing'
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, name)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        if (!await until(() => document.querySelector('.modal.search .sr')?.textContent.includes(name))) return 'project not listed: ' + name
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        if (!await until(() => !document.querySelector('.modal'))) return 'search did not close'
        return context()
      }
      let failed = await newProject('Panel A')
      if (failed) return failed
      if (failed = await context()) return failed
      panel().querySelector('[data-tip="Agregar archivo"]').click()
      if (!await until(hasFile)) return 'file was not added to project A'
      if (failed = await newProject('Panel B')) return failed
      if (failed = await context()) return failed
      if (hasFile()) return 'project B starts with the files of project A'
      // The panel stays open on both switches.
      if (failed = await openProject('Panel A')) return failed
      if (!hasFile()) return 'panel kept showing project B after opening project A'
      if (failed = await openProject('Panel B')) return failed
      if (hasFile()) return 'panel kept showing project A after opening project B'
      key('.')
      document.querySelector('.sb-nav button[title="Ctrl+N"]').click()
      return true
    })().catch(error => String(error.stack))`)
    assert.equal(projectPanel, true)
    const pinnedProjects = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i=0; i<100; i++) { const value=predicate(); if(value)return value; await new Promise(r=>setTimeout(r,30)) } throw new Error('UI timeout') }
      const listed = () => [...document.querySelectorAll('.item .t')].some(el=>el.textContent==='Panel A')
      const mode = name => document.querySelector('[data-tip='+name+']').click()
      const pin = async label => {
        ;[...document.querySelectorAll('.sb-nav .row')].find(el=>el.textContent.includes('Proyectos')).click()
        const card = await until(()=>[...document.querySelectorAll('.pcard')].find(el=>el.textContent.includes('Panel A')))
        card.querySelector('.pinb[data-tip='+label+']').click()
      }
      mode('Chat'); await pin('Fijar'); await until(listed)
      mode('Code'); await new Promise(r=>setTimeout(r,100))
      if(!listed()) return 'pinned project missing in Code'
      await pin('Desfijar'); await until(()=>!listed())
      mode('Chat'); document.querySelector('.sb-nav button[title="Ctrl+N"]').click()
      return true
    })().catch(error=>String(error.stack))`)
    assert.equal(pinnedProjects, true)
    pickedFolder = profile
    if (process.argv.includes('--show-code-selectors')) {
      await window.webContents.executeJavaScript(`(async () => {
        document.querySelector('.code-selectors > .sel').click()
        const until = async predicate => { for (let i=0;i<100;i++) { const result=predicate(); if(result)return result; await new Promise(r=>setTimeout(r,30)) } }
        const row=await until(()=>Array.from(document.querySelectorAll('.menu .mi-row')).find(el=>el.textContent.includes('segunda-carpeta')))
        row.querySelector('[aria-label="Agregar a esta sesión"]').click()
        await until(()=>document.querySelector('.code-selectors > .sel')?.textContent.includes('2 carpetas'))
      })()`)
      window.setTitle('CAS — prueba visual de selectores')
      window.show()
      await window.webContents.executeJavaScript(`document.documentElement.dataset.theme='light'; document.querySelector('.code-selectors > .sel').click()`)
      console.log('Ventana de prueba visual lista')
      await new Promise(resolve => setTimeout(resolve, 90000))
    }
    const uiFolderA = path.join(profile, 'chat-alpha'), uiFolderB = path.join(profile, 'chat-beta')
    await mkdir(uiFolderA); await mkdir(uiFolderB)
    assert('folder' in await folderRegistry.register(async () => uiFolderA))
    const uiFolderBRecord = await folderRegistry.register(async () => uiFolderB)
    assert('folder' in uiFolderBRecord)
    await window.webContents.executeJavaScript(`document.querySelector('[data-tip=Chat]').click()` )
    await new Promise(resolve => setTimeout(resolve, 100))
    await window.webContents.executeJavaScript(`document.querySelector('.sb-nav button[title="Ctrl+N"]').click()` )
    await new Promise(resolve => setTimeout(resolve, 100))
    pickQueue.push(uiFolderA, uiFolderB)
    const chatFoldersUi = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i=0; i<100; i++) { const value=predicate(); if(value)return value; await new Promise(r=>setTimeout(r,30)) } throw new Error('UI timeout') }
      const selector = await until(()=>document.querySelector('.selrow .sel.plain'))
      const escape = async () => { document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); await until(()=>!document.querySelector('.menu')) }
      const open = async () => { selector.click(); await until(()=>document.querySelector('.menu .msearch')) }
      const row = name => [...document.querySelectorAll('.menu .mi-row')].find(el=>el.textContent.includes(name))
      const addFromPlus = async () => {
        document.querySelector('.composer [data-tip=Adjuntar]').click()
        const add = await until(()=>[...document.querySelectorAll('.menu .mi')].find(el=>el.textContent==='Agregar carpeta'))
        if(add.getAttribute('aria-haspopup')) throw new Error('Agregar carpeta must not open a submenu')
        add.click()
      }
      const actions = () => [...document.querySelectorAll('.menu .mi')].slice(-2).map(el=>el.textContent).join('|')
      await open()
      if(document.querySelector('.menu .mi-row')) return 'registered folders must not be listed'
      if(actions()!=='Nuevo proyecto|Agregar carpeta') return 'wrong selector actions'
      const offered=[...document.querySelectorAll('.menu .mi')].map(el=>el.textContent)
      if(!offered.includes('Panel A') || !offered.includes('Panel B')) return 'projects missing from the selector: '+offered.join('|')
      ;[...document.querySelectorAll('.menu .mi')].at(-1).click()
      const prompt = await until(()=>document.querySelector('.folder-trust[open]'))
      const buttons = [...prompt.querySelectorAll('button')]
      if(buttons.map(b=>b.textContent).join('|')!=='Cancelar|Permitir siempre|Permitir') return 'wrong trust actions'
      buttons.find(b=>b.textContent==='Permitir').click()
      await until(()=>selector.textContent.includes('chat-alpha'))
      await addFromPlus()
      const persistent = await until(()=>document.querySelector('.folder-trust[open]'))
      ;[...persistent.querySelectorAll('button')].find(b=>b.textContent==='Permitir siempre').click()
      await until(()=>selector.textContent.includes('chat-alpha +1'))
      await open(); const selected = [row('chat-alpha'), row('chat-beta')]
      if(!selected.every(el=>el?.querySelector('.chk'))) return 'missing selection checks'
      if(document.querySelectorAll('.menu .mi-row').length!==2 || document.querySelector('.menu small')) return 'selector must list only the context, compact'
      const input = document.querySelector('.menu .msearch input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'chat-al'); input.dispatchEvent(new Event('input',{bubbles:true}))
      await new Promise(r=>setTimeout(r,50))
      if(document.querySelectorAll('.menu .mi-row').length!==2) return 'search must not filter folders'
      row('chat-beta').querySelector('[aria-label="Establecer como predeterminado"]').click()
      await until(()=>row('chat-beta')?.querySelector('[aria-label="Quitar predeterminado"]'))
      row('chat-beta').querySelector('[aria-label="Quitar predeterminado"]').click()
      await escape()
      const mode = [...document.querySelectorAll('.selrow .sel.plain')].at(-1)
      mode.click()
      const menu = await until(()=>document.querySelector('.menu'))
      const labels=[...menu.querySelectorAll('button')].map(b=>b.textContent)
      if(labels.length!==2 || !labels.some(x=>x.includes('Manual')) || !labels.some(x=>x.includes('Automático'))) return 'wrong chat modes'
      ;[...menu.querySelectorAll('button')].find(b=>b.textContent.includes('Manual')).click()
      await until(()=>mode.textContent==='Manual')
      return true
    })().catch(error=>String(error.stack))`)
    assert.equal(chatFoldersUi, true)
    assert.equal(chatFolderPrompts, 2)
    assert(await folderRegistry.trustedRoot(uiFolderBRecord.folder.selection.folderId))
    // «Carpetas de confianza»: the shared trust records, listed and revoked from Aplicación de escritorio. Code keeps its folder list.
    const trustedUi = await window.webContents.executeJavaScript(`(async () => {
      const until = async predicate => { for (let i=0; i<100; i++) { const value=predicate(); if(value)return value; await new Promise(r=>setTimeout(r,30)) } throw new Error('UI timeout') }
      const section = name => [...document.querySelectorAll('.snav .row')].find(el=>el.textContent===name)
      const rows = () => [...document.querySelectorAll('.tf .tf-row')]
      window.dispatchEvent(new KeyboardEvent('keydown',{key:',',ctrlKey:true,bubbles:true}))
      ;(await until(()=>section('Aplicación de escritorio'))).click()
      await until(()=>document.querySelector('.scont').textContent.includes('Mantener CAS en ejecución en la bandeja del sistema'))
      document.querySelector('[aria-label="Administrar carpetas de confianza"]').click()
      const row = await until(()=>rows().find(el=>el.textContent.includes('chat-beta')))
      row.querySelector('button').click()
      await until(()=>!rows().some(el=>el.textContent.includes('chat-beta')))
      ;[...document.querySelectorAll('.tf button')].find(b=>b.textContent==='Listo').click()
      await until(()=>!document.querySelector('.tf'))
      section('Code').click()
      await until(()=>document.querySelector('.cs-folders')?.textContent.includes('chat-beta'))
      if(!document.querySelector('[aria-label="Permisos guardados"], .cs-pproject, .cs-folders')) return 'code settings missing'
      document.querySelector('.setm [aria-label=Cerrar]').click()
      return true
    })().catch(error=>String(error.stack))`)
    assert.equal(trustedUi, true)
    assert.equal(await folderRegistry.trustedRoot(uiFolderBRecord.folder.selection.folderId), undefined)
    await stat(uiFolderB)
    // A clicked notification: the real preload and store open that conversation over the Settings dialog.
    const notified = (repo.ui() as { convs?: { id: string; title: string; kind?: string }[] }).convs!.find(item => item.kind !== 'code')!
    assert(notified, 'Se espera una conversación de Chat guardada')
    await window.webContents.executeJavaScript(`document.querySelector('.sb-nav button[title="Ctrl+N"]').click(); window.dispatchEvent(new KeyboardEvent('keydown',{key:',',ctrlKey:true,bubbles:true}))`)
    window.webContents.send('app:open-conversation', notified.id, 'chat')
    assert.equal(await window.webContents.executeJavaScript(`(async () => {
      for (let i=0; i<100; i++) { if (!document.querySelector('.snav') && [...document.querySelectorAll('.item.on .t')].some(el=>el.textContent===${JSON.stringify(notified.title)})) return true; await new Promise(r=>setTimeout(r,30)) }
      return false
    })()`), true)
    console.log('Chat: selector múltiple, nombre y ruta, estrella, permisos independientes y confirmaciones reales en Electron OK')
    const raceId = randomUUID()
    holdNextTitle = true
    const answering = chat.request({ ...value, id: raceId, text: 'Una pregunta en castellano' })
    assert.equal(chat.busy(), true)
    assert.equal((await answering).error, undefined)
    assert.equal(chat.busy(), false)
    assert.deepEqual(await waitForTitle(raceId, 'provisional'), { title: 'Una pregunta en castellano', titleSource: 'provisional' })
    for (let i = 0; i < 100 && !heldTitle; i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert(heldTitle, 'The title request must be pending while Chat can continue')
    const titleCount = titleRequests.length
    assert.equal((await chat.request({ ...value, id: raceId, text: 'Continuar mientras se genera el título' })).error, undefined)
    assert.equal(titleRequests.length, titleCount)
    assert.deepEqual((await chat.request({ action: 'rename', id: raceId, title: 'Nombre manual' })).title, { title: 'Nombre manual', titleSource: 'manual' })
    heldTitle(); heldTitle = undefined
    assert.deepEqual(await waitForTitle(raceId, 'manual'), { title: 'Nombre manual', titleSource: 'manual' })
    const reopenedTitles = chatService(profile, repo, catalog.chatModel, () => {})
    assert.deepEqual((await reopenedTitles.request({ action: 'read', id: raceId })).title, { title: 'Nombre manual', titleSource: 'manual' })
    let failedId = randomUUID()
    failNextTitle = true
    assert.equal((await chat.request({ ...value, id: failedId, text: 'Título de reserva' })).error, undefined)
    for (let i = 0; i < 100 && failNextTitle; i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert(!failNextTitle)
    assert.deepEqual(await waitForTitle(failedId, 'provisional'), { title: 'Título de reserva', titleSource: 'provisional' })
    const failedCount = titleRequests.length
    assert.equal((await reopenedTitles.request({ ...value, id: failedId, text: 'Otra pregunta después de reiniciar' })).error, undefined)
    assert.equal(titleRequests.length, failedCount)
    await reopenedTitles.stop()
    console.log('Chat: título provisional, generación nativa asíncrona única, persistencia, edición manual y fallback OK')

    console.log('Selección múltiple de carpetas en Electron, confianza única y retiro de una raíz de sesión OK')
    console.log('E3.3: administración global, confirmación, cancelación, revocación y nueva confianza en Electron OK')
    console.log('Chat con Pi: multimodal, adjuntos múltiples, historial, reintentos, rechazo y borrador. Streaming, razonamiento, cancelación y Composer OK')
    process.exitCode = 0
  } finally {
    await code?.stop()
    await chat?.stop()
    await catalog?.close()
    window?.destroy()
    db.close()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    if (path.dirname(profile) === temp && path.basename(profile).startsWith('cas-chat-test-')) {
      await rm(profile, { recursive: true, force: true }).catch(() => {})
    }
  }
}
void main().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1) })
