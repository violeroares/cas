import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDatabase } from '../electron/database'
import { openExternalTerminal } from '../electron/external-terminal'
import { executionProtection } from '../electron/execution-protection'
import { resolveGitExecutable } from '../electron/git-executable'
import { localExecutionService } from '../electron/local-execution'
import { localFolders } from '../electron/local-folders'
import { workspaces } from '../electron/workspaces'
import { worktreeLinks } from '../electron/worktree-links'
import { validWorktreeRequest, worktreeController } from '../electron/worktree-ipc'
import { worktreeService } from '../electron/worktree-service'
import { githubPage } from '../electron/github-remote'
import { gitService } from '../electron/git-service'
import { gitController } from '../electron/git-ipc'
import { worktreeSessions } from '../electron/worktree-session'
import { validChatRequest } from '../electron/chat-ipc'
import { chooseWorktree } from '../src/worktree-choice'
import type { WorktreeEligibility } from '../src/worktree-contract'

const gitExe = resolveGitExecutable()
assert(gitExe, 'Las pruebas necesitan Git instalado.')
const base = await realpath(await mkdtemp(path.join(tmpdir(), 'cas-worktree-session-test-')))
const profile = path.join(base, 'cas-private-profile')
await mkdir(profile)
const db = openDatabase(profile)
const protection = executionProtection(profile)
const links = worktreeLinks(db)
const identity = { GIT_AUTHOR_NAME: 'CAS', GIT_AUTHOR_EMAIL: 'cas@example.invalid', GIT_COMMITTER_NAME: 'CAS', GIT_COMMITTER_EMAIL: 'cas@example.invalid' }
const git = (cwd: string, ...args: string[]) => execFileSync(gitExe!, ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...identity } }).trim()
const execution = localExecutionService(protection, { worktrees: () => links })
const folders = localFolders(db, undefined, undefined, id => { execution.revokeFolder(id) })
const spaces = workspaces(db, folders)
const service = worktreeService(protection, () => links)
const opened: Array<[string, string]> = []
const sessions = worktreeSessions({ spaces: () => spaces, links: () => links, service: () => service,
  explorer: async dir => { opened.push(['explorer', dir]); return '' }, terminal: async dir => { opened.push(['terminal', dir]) } })
let counter = 0
const conversation = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`

async function pick(dir: string) { await mkdir(dir, { recursive: true }); const result = await folders.select(async () => dir, async () => true); assert('folder' in result); return result.folder.selection.folderId as string }
async function repo(name: string) {
  const dir = path.join(base, name); await mkdir(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  await writeFile(path.join(dir, 'README.md'), 'principal\n'); git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'inicial')
  return { dir, id: await pick(dir) }
}
const failure = (work: Promise<unknown>, pattern: RegExp) => assert.rejects(work, error => pattern.test((error as Error).message))
const count = (dir: string) => git(dir, 'worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).length

try {
  // ---- inspect: read-only facts of a repository ----
  const r = await repo('proyecto')
  git(r.dir, 'branch', 'desarrollo'); git(r.dir, 'branch', 'feature/x')
  await writeFile(path.join(r.dir, 'SOLO-EN-DESARROLLO.txt'), 'dev\n')
  git(r.dir, 'checkout', '-q', 'desarrollo'); git(r.dir, 'add', '.'); git(r.dir, 'commit', '-q', '-m', 'desarrollo')
  git(r.dir, 'checkout', '-q', 'main')
  let facts = await service.inspect(r.dir)
  assert.equal(facts.current, 'main'); assert.deepEqual(facts.branches, ['desarrollo', 'feature/x', 'main']); assert(facts.hasCommits)
  git(r.dir, 'checkout', '-q', '--detach'); facts = await service.inspect(r.dir)
  assert.equal(facts.current, null, 'HEAD desacoplado no impide inspeccionar ni elegir una rama local como base'); assert(facts.branches.includes('main'))
  git(r.dir, 'checkout', '-q', 'main')
  const empty = path.join(base, 'vacio'); await mkdir(empty); git(empty, 'init', '-q', '-b', 'main')
  assert.equal((await service.inspect(empty)).hasCommits, false)
  await failure(service.inspect(path.join(base, 'no-existe')), /./)

  // ---- eligibility ----
  const ok = await sessions.eligibility({ folderIds: [r.id] }) as Extract<WorktreeEligibility, { ok: true }>
  assert(ok.ok && ok.repository.current === 'main' && ok.shared === 0 && ok.repository.branches.length === 3)
  const plain = await pick(path.join(base, 'suelta')); const aux = await pick(path.join(base, 'auxiliar'))
  const none = await sessions.eligibility({ folderIds: [plain] }); assert(!none.ok && none.reason === 'not-repository')
  const emptyId = await pick(empty); const noCommits = await sessions.eligibility({ folderIds: [emptyId] }); assert(!noCommits.ok && noCommits.reason === 'no-commits')
  const other = await repo('otro'); const several = await sessions.eligibility({ folderIds: [r.id, other.id] }); assert(!several.ok && several.reason === 'multiple-repositories')
  const mixed = await sessions.eligibility({ folderIds: [r.id, aux] }); assert(mixed.ok && mixed.shared === 1, 'Una carpeta externa auxiliar no impide el worktree')
  const unknown = await sessions.eligibility({ folderIds: ['11111111-1111-4111-8111-111111111111'] }); assert(!unknown.ok && unknown.reason === 'not-trusted')

  // ---- first send: real creation from a branch different from the active one, other folder shared ----
  const first = conversation()
  assert.deepEqual(await sessions.ensure({ conversationId: first, selection: { folderIds: [r.id, aux] }, baseRef: 'desarrollo', hasHistory: false }), { created: true })
  const bindings = links.bindings(first); assert.equal(bindings.length, 1, 'Solo las carpetas del repositorio se vinculan; la externa sigue compartida (Local)')
  const record = links.get(bindings[0]!.worktreeId)!
  assert.equal(record.baseRef, 'desarrollo'); assert.equal(record.state, 'active'); assert.equal(git(r.dir, 'branch', '--show-current'), 'main', 'La rama activa del repositorio original no cambia')
  assert(existsSync(path.join(record.path, 'SOLO-EN-DESARROLLO.txt')), 'El worktree parte de la rama elegida, no de la activa')
  assert.equal(git(record.path, 'rev-parse', 'HEAD'), git(r.dir, 'rev-parse', 'desarrollo'))
  assert.equal(count(r.dir), 2)
  // repeat / reopen: the link wins, a different renderer parameter is ignored, nothing new is created
  assert.deepEqual(await sessions.ensure({ conversationId: first, selection: { folderIds: [r.id, aux] }, baseRef: 'main', hasHistory: true }), { created: false })
  assert.equal(count(r.dir), 2); assert.equal(links.get(links.bindings(first)[0]!.worktreeId)!.baseRef, 'desarrollo')

  // ---- describe / open resolve from the registered link only ----
  const described = await sessions.describe(first)
  assert(described.linked && described.usable && described.branch === record.branch && described.baseRef === 'desarrollo' && described.path === record.path)
  assert.deepEqual(await sessions.describe(conversation()), { linked: false })
  await sessions.open(first, 'explorer'); await sessions.open(first, 'terminal')
  assert.deepEqual(opened, [['explorer', record.path], ['terminal', record.path]])
  await failure(sessions.open(conversation(), 'terminal'), /no usa un worktree/)

  // ---- concurrency: two sends at once make one worktree ----
  const racing = conversation()
  const both = await Promise.all([sessions.ensure({ conversationId: racing, selection: { folderIds: [r.id] }, baseRef: 'main', hasHistory: false }), sessions.ensure({ conversationId: racing, selection: { folderIds: [r.id] }, baseRef: 'main', hasHistory: false })])
  assert(both.every(item => item.created) && links.bindings(racing).length === 1); assert.equal(count(r.dir), 3, 'Dos envíos simultáneos crean un solo worktree')

  // ---- refusals leave nothing behind ----
  const before = count(r.dir)
  for (const [input, pattern] of [
    [{ selection: { folderIds: [r.id] }, baseRef: 'no-existe', hasHistory: false }, /rama base/],
    [{ selection: { folderIds: [r.id] }, baseRef: 'main', hasHistory: true }, /ya empezó/],
    [{ selection: { folderIds: [r.id, other.id] }, baseRef: 'main', hasHistory: false }, /un solo repositorio/],
    [{ selection: { folderIds: [plain] }, baseRef: 'main', hasHistory: false }, /repositorio Git/],
    [{ selection: { folderIds: [r.id] }, baseRef: 'cas/wt-aaaaaaaaaa', hasHistory: false }, /rama base/],
  ] as const) {
    const id = conversation(); await failure(sessions.ensure({ conversationId: id, ...input }), pattern)
    assert.equal(links.bindings(id).length, 0, 'Sin fallback silencioso a Local: no queda vínculo')
  }
  const controller = new AbortController(); controller.abort()
  const cancelled = conversation(); await failure(sessions.ensure({ conversationId: cancelled, selection: { folderIds: [r.id] }, baseRef: 'main', hasHistory: false, signal: controller.signal }), /cancelada/)
  assert.equal(count(r.dir), before)

  // ---- interruption between create and bind: the retry adopts the worktree, never a second one ----
  const interrupted = conversation()
  const orphan = (await service.create({ folderId: r.id, path: r.dir }, 'main', { conversationId: interrupted })).worktree
  assert.equal(links.bindings(interrupted).length, 0); const withOrphan = count(r.dir)
  assert.deepEqual(await sessions.ensure({ conversationId: interrupted, selection: { folderIds: [r.id] }, baseRef: 'main', hasHistory: false }), { created: true })
  assert.equal(links.bindings(interrupted)[0]!.worktreeId, orphan.id); assert.equal(count(r.dir), withOrphan)
  // same, but another base was chosen meanwhile: the unused one is replaced
  const changed = conversation()
  const stale = (await service.create({ folderId: r.id, path: r.dir }, 'main', { conversationId: changed })).worktree
  await sessions.ensure({ conversationId: changed, selection: { folderIds: [r.id] }, baseRef: 'desarrollo', hasHistory: false })
  const replacement = links.get(links.bindings(changed)[0]!.worktreeId)!
  assert.notEqual(replacement.id, stale.id); assert.equal(replacement.baseRef, 'desarrollo'); assert(!existsSync(stale.path)); assert.equal(count(r.dir), withOrphan + 1)

  // ---- a binding that no longer holds fails safe: no description as usable, no open ----
  await rm(record.path, { recursive: true, force: true })
  const gone = await sessions.describe(first); assert(gone.linked && !gone.usable)
  await failure(sessions.open(first, 'terminal'), /no está disponible/)

  // ---- IPC validation: the renderer names selections and conversations, never paths ----
  const id = conversation()
  for (const good of [{ action: 'eligibility', selection: { folderIds: [r.id] } }, { action: 'describe', conversationId: id }, { action: 'open', conversationId: id, target: 'terminal' }]) assert(validWorktreeRequest(good), JSON.stringify(good))
  for (const bad of [null, [], {}, { action: 'open', conversationId: id, target: 'cmd' }, { action: 'open', conversationId: id, target: 'terminal', path: 'C:\\' }, { action: 'open', conversationId: 'x', target: 'explorer' },
    { action: 'describe', conversationId: id, extra: 1 }, { action: 'eligibility', selection: { folderIds: [] } }, { action: 'eligibility', selection: { path: 'C:\\' } }, { action: 'create' }]) assert(!validWorktreeRequest(bad), JSON.stringify(bad))
  const ipc = worktreeController(() => sessions)
  assert('error' in await ipc.request({ action: 'open', conversationId: id, target: 'terminal', path: 'C:\\Windows' }))
  assert('eligibility' in await ipc.request({ action: 'eligibility', selection: { folderIds: [r.id] } }))
  assert('error' in await worktreeController(() => undefined).request({ action: 'describe', conversationId: id }))
  const wire = (scope: unknown, extra: object = {}) => ({ action: 'send', id, text: 'hola', model: JSON.stringify(['openai', 'm']), effort: 'medium', scope, ...extra })
  const okScope = { folderIds: [r.id], mode: 'Manual' }
  assert(validChatRequest(wire({ ...okScope, worktree: { baseRef: 'feature/x' } }), 'code'), 'worktree válido en Code')
  assert(!validChatRequest(wire({ ...okScope, worktree: { baseRef: 'feature/x' } }), 'chat'), 'Chat no admite worktree')
  for (const baseRef of ['', '--upload-pack=x', '/abs', 'a b', 'a;b', 'x'.repeat(201), 5, undefined]) assert(!validChatRequest(wire({ ...okScope, worktree: { baseRef } }), 'code'), String(baseRef))
  assert(!validChatRequest(wire({ ...okScope, worktree: { baseRef: 'main', path: 'C:\\' } }), 'code'), 'Sin rutas del renderer')
  assert(!validChatRequest(wire({ ...okScope, worktree: 'main' }), 'code'))

  // ---- preferences are initial values only ----
  const eligible: WorktreeEligibility = { ok: true, shared: 0, repository: { name: 'p', current: 'main', branches: ['desarrollo', 'main'] } }
  assert.deepEqual(chooseWorktree({ eligibility: eligible }), { on: false, base: 'main', source: 'default' })
  assert.deepEqual(chooseWorktree({ eligibility: eligible, folderDefault: true }), { on: true, base: 'main', source: 'folder' })
  assert.deepEqual(chooseWorktree({ eligibility: eligible, folderDefault: true, environmentOn: true, environmentBase: 'desarrollo' }), { on: true, base: 'desarrollo', source: 'environment' })
  assert.deepEqual(chooseWorktree({ eligibility: eligible, folderDefault: true, explicitOn: false }), { on: false, base: 'main', source: 'explicit' })
  assert.equal(chooseWorktree({ eligibility: eligible, environmentOn: true, environmentBase: 'borrada' }).base, 'main', 'Una rama guardada que ya no existe vuelve a la actual')
  assert.equal(chooseWorktree({ eligibility: eligible, explicitOn: true, explicitBase: 'desarrollo', environmentOn: true, environmentBase: 'main' }).base, 'desarrollo')
  const blocked = chooseWorktree({ eligibility: { ok: false, reason: 'not-repository', message: 'No' }, folderDefault: true, explicitOn: true }); assert(!blocked.on && blocked.blocked === 'No')
  const defaults = db.prepare('SELECT COUNT(*) AS n FROM folder_worktree_defaults').get() as { n: number }; assert.equal(defaults.n, 0)
  assert.equal(folders.setWorktreeDefault(r.id, true), true); assert.equal((await folders.registry()).find(item => item.folderId === r.id)!.worktreeDefault, true)
  assert.equal(folders.setWorktreeDefault('11111111-1111-4111-8111-111111111111', true), false)
  assert.equal(folders.setWorktreeDefault(r.id, false), true); assert.equal((await folders.registry()).find(item => item.folderId === r.id)!.worktreeDefault, false)
  folders.setWorktreeDefault(r.id, true)
  const stillLinked = links.get(links.bindings(changed)[0]!.worktreeId)!; assert.equal(stillLinked.baseRef, 'desarrollo', 'Una preferencia nunca modifica una sesión ya vinculada')

  // ---- external terminal: absolute executable, argument array, no shell, no input in the command ----
  const calls: Array<{ command: string; args: readonly string[]; options: { cwd?: unknown; shell?: unknown } }> = []
  const fake = (command: string, args: readonly string[], options: { cwd?: unknown; shell?: unknown }) => {
    calls.push({ command, args, options })
    const handlers: Record<string, () => void> = {}
    const child = { once: (event: string, fn: () => void) => { handlers[event] = fn; if (event === 'spawn') queueMicrotask(fn); return child }, unref: () => undefined }
    return child as never
  }
  const env = { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', SystemRoot: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--x' }
  const dir = path.join(base, 'dir con espacios & (raro)')
  await openExternalTerminal(dir, { spawn: fake as never, platform: 'win32', env, exists: () => true })
  assert(path.isAbsolute(calls[0]!.command) && /wt\.exe$/.test(calls[0]!.command)); assert.deepEqual(calls[0]!.args, ['-d', dir]); assert.equal(calls[0]!.options.shell, false)
  await openExternalTerminal(dir, { spawn: fake as never, platform: 'win32', env, exists: () => false })
  assert(/cmd\.exe$/i.test(calls[1]!.command) && path.isAbsolute(calls[1]!.command)); assert.deepEqual(calls[1]!.args, ['/d', '/c', 'start', '', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-NoLogo', '-NoExit']); assert.equal(calls[1]!.options.cwd, dir)
  assert(!('ELECTRON_RUN_AS_NODE' in ((calls[1]!.options as { env: object }).env)))
  await failure(openExternalTerminal('relativa', { spawn: fake as never, platform: 'win32', env }), /inválida/)
  await failure(openExternalTerminal(dir, { spawn: fake as never, platform: 'linux', env }), /Windows/)

  // ---- GitHub remote (read locally) and showing the original folder ----
  for (const [url, page] of [['https://github.com/acme/app.git', 'https://github.com/acme/app'], ['git@github.com:acme/app.git', 'https://github.com/acme/app'], ['ssh://git@github.com/acme/app', 'https://github.com/acme/app'],
    ['https://user:token@github.com/acme/app.git', 'https://github.com/acme/app'], ['https://GitHub.com/acme/app/', 'https://github.com/acme/app']] as const) assert.equal(githubPage([{ name: 'origin', url }]), page, url)
  for (const url of ['https://evil.example/github.com/acme/app', 'https://github.com.evil.example/acme/app', 'http://github.com/acme/app', 'file:///C:/repo', 'C:\\repo', 'https://github.com/acme', 'https://github.com/a b/app', 'git@github.com:acme/..', 'javascript:alert(1)', '']) assert.equal(githubPage([{ name: 'origin', url }]), null, url)
  assert.equal(githubPage([{ name: 'fork', url: 'https://github.com/me/app' }, { name: 'origin', url: 'https://github.com/acme/app' }]), 'https://github.com/acme/app', 'origin tiene prioridad')
  const reader = gitService(protection)
  const scopeOf = async (folderId: string) => (await spaces.bindLocalFileScopes({ folderId }))[0]!
  assert.deepEqual(await reader.remote(await scopeOf(r.id)), { ok: true, github: null }, 'Sin remoto no hay enlace')
  git(r.dir, 'remote', 'add', 'origin', 'https://github.com/acme/app.git')
  assert.deepEqual(await reader.remote(await scopeOf(r.id)), { ok: true, github: 'https://github.com/acme/app' })
  git(r.dir, 'remote', 'set-url', 'origin', 'https://gitlab.com/acme/app.git')
  assert.deepEqual(await reader.remote(await scopeOf(r.id)), { ok: true, github: null }, 'Otros servidores no se tratan como GitHub')
  // through the same Git IPC the renderer uses (conversation + selection), for a Local conversation and for a linked one
  git(r.dir, 'remote', 'set-url', 'origin', 'git@github.com:acme/app.git')
  const gitIpc = gitController(spaces, reader, { set: () => undefined, stop: () => undefined } as never, () => links)
  const viaIpc = await gitIpc.request({ action: 'remote', conversationId: conversation(), selection: { folderIds: [r.id] } })
  assert.deepEqual(viaIpc, { remote: { ok: true, github: 'https://github.com/acme/app' } }, JSON.stringify(viaIpc))
  const viaWorktree = await gitIpc.request({ action: 'remote', conversationId: first, selection: { folderIds: [r.id] } })
  assert('remote' in viaWorktree || 'error' in viaWorktree)
  opened.length = 0
  await sessions.reveal({ folderIds: [r.id, aux] }, aux); await sessions.reveal({ folderId: r.id })
  assert.deepEqual(opened.map(item => item[1]), [path.join(base, 'auxiliar'), r.dir], 'Se abre la carpeta original elegida, nunca un worktree')
  opened.length = 0; await sessions.reveal({ folderId: r.id }, undefined, 'terminal')
  assert.deepEqual(opened, [['terminal', r.dir]], 'La terminal se abre en la carpeta original de una sesión Local')
  assert(validWorktreeRequest({ action: 'reveal', selection: { folderId: r.id }, target: 'terminal' }) && !validWorktreeRequest({ action: 'reveal', selection: { folderId: r.id }, target: 'cmd' }))
  await failure(sessions.reveal({ folderIds: [r.id] }, aux), /no pertenece/)
  await failure(sessions.reveal({ folderId: '11111111-1111-4111-8111-111111111111' }), /no tiene confianza|no está disponible/)
  assert(validWorktreeRequest({ action: 'reveal', selection: { folderId: r.id } }) && validWorktreeRequest({ action: 'reveal', selection: { folderId: r.id }, folderId: r.id }))
  assert(!validWorktreeRequest({ action: 'reveal', selection: { folderId: r.id }, path: 'C:\\' }) && !validWorktreeRequest({ action: 'reveal', selection: { folderId: r.id }, folderId: 'x' }) && !validWorktreeRequest({ action: 'reveal' }))

  console.log('E4.4.4: integración de worktrees (inspección, elegibilidad, creación desde otra rama, concurrencia, reapertura, adopción tras interrupción, cancelación, IPC, preferencias y terminal externa) OK.')
} finally {
  await execution.shutdown?.().catch(() => undefined)
  db.close()
  await rm(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
}
