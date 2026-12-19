import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { openDatabase } from '../electron/database'
import { executionProtection } from '../electron/execution-protection'
import { worktreeLinks } from '../electron/worktree-links'
import { gitController, validGitRequest } from '../electron/git-ipc'
import { gitService } from '../electron/git-service'
import { gitWatcher, relevantChange } from '../electron/git-watch'
import { localFolders } from '../electron/local-folders'
import { workspaces } from '../electron/workspaces'

try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { console.log('E4.3.2: Git no está instalado; se omite la prueba de IPC de Git.'); process.exit(0) }

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const selection = { folderId: id(1) }

// Request validation: exact shapes only.
for (const request of [
  { action: 'status', selection }, { action: 'branches', selection: { workspaceId: id(2) } }, { action: 'watch', selection: { folderIds: [id(1), id(2)] }, folderId: id(2) },
  { action: 'log', selection, limit: 10 }, { action: 'diff', selection, mode: 'head' }, { action: 'diff', selection, path: 'src/a.ts', mode: 'staged' }, { action: 'unwatch' },
].map(request => request.action === 'unwatch' ? request : { conversationId: id(9), ...request })) assert(validGitRequest(request), JSON.stringify(request))
for (const request of [
  null, [], 'status', {}, { action: 'commit', selection }, { action: 'status' }, { action: 'status', selection: {} }, { action: 'status', selection: { folderId: 'no-uuid' } },
  { action: 'status', selection: { folderId: id(1), workspaceId: id(2) } }, { action: 'status', selection: { folderIds: [] } }, { action: 'status', selection: { folderIds: [id(1), id(1)] } },
  { action: 'status', selection: { path: 'C:\\' } }, { action: 'status', selection, extra: true }, { action: 'status', selection, folderId: 'x' }, { action: 'unwatch', selection },
  { action: 'log', selection, limit: 0 }, { action: 'log', selection, limit: 1.5 }, { action: 'log', selection, limit: 100000 }, { action: 'diff', selection, mode: 'all' },
  { action: 'diff', selection, path: '' }, { action: 'diff', selection, path: 'x'.repeat(1025) }, { action: 'diff', selection, path: 5 }, { action: 'branches', selection, limit: 3 },
].map(request => request && typeof request === 'object' && !Array.isArray(request) && (request as { action?: unknown }).action !== 'unwatch' ? { conversationId: id(9), ...request } : request)) assert(!validGitRequest(request), 'Debe rechazarse: ' + JSON.stringify(request))
// A request must name its conversation: a missing or malformed id is refused, never answered as Local.
for (const request of [{ action: 'status', selection }, { action: 'status', selection, conversationId: 'no-uuid' }, { action: 'status', selection, conversationId: 5 }, { action: 'diff', selection, mode: 'head', conversationId: '' }, { action: 'watch', selection, conversationId: null }]) assert(!validGitRequest(request), JSON.stringify(request))

// Watch relevance: working tree edits and repository state count; Git internals and dependency folders do not.
assert(relevantChange('src/app.ts', false) && relevantChange('', false) && relevantChange('.git', false) && relevantChange('.git/HEAD', false) && relevantChange('.git\\refs\\heads\\main', false))
assert(!relevantChange('.git/objects/ab/cdef', false) && !relevantChange('.git/index.lock', false) && !relevantChange('node_modules/x/index.js', false) && !relevantChange('a/node_modules/x', false))
assert(relevantChange('HEAD', true) && relevantChange('index', true) && relevantChange('refs/heads/x', true) && !relevantChange('objects/pack/p.pack', true) && !relevantChange('index.lock', true))

const base = await mkdtemp(path.join(tmpdir(), 'cas-git-ipc-test-'))
const privateProfile = path.join(base, 'cas-private-profile')
await mkdir(privateProfile)
const db = openDatabase(privateProfile)
const protection = executionProtection(privateProfile)
const folders = localFolders(db)
const spaces = workspaces(db, folders)
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_AUTHOR_NAME: 'P', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'P', GIT_COMMITTER_EMAIL: 'p@example.invalid' } })
let changes = 0
const watcher = gitWatcher(() => { changes++ }, 100)
const service = gitService(protection)
const links = worktreeLinks(db)
const controller = gitController(spaces, service, watcher, () => links)
try {
  const repo = path.join(base, 'repo'), plain = path.join(base, 'plain'), sub = path.join(repo, 'sub')
  await mkdir(repo); await mkdir(plain)
  git(repo, 'init', '-q', '-b', 'main'); await mkdir(sub); await writeFile(path.join(sub, 's.txt'), 'uno\n'); git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'inicio')
  const pick = async (directory: string) => { const result = await folders.select(async () => directory, async () => true); assert('folder' in result); return result.folder.selection.folderId }
  const repoId = await pick(repo), plainId = await pick(plain), subId = await pick(sub)
  const workspaceId = await spaces.save({ name: 'Entorno', folders: [{ folderId: subId }, { folderId: repoId }] })

  // Typed replies for a trusted repository, a plain folder, a subfolder and a workspace.
  const status = await controller.request({ conversationId: id(9), action: 'status', selection: { folderId: repoId } })
  assert('status' in status && status.status.ok && status.status.status.head.branch === 'main' && status.status.status.clean)
  const none = await controller.request({ conversationId: id(9), action: 'status', selection: { folderId: plainId } })
  assert('status' in none && !none.status.ok && none.status.reason === 'not-repository')
  const inSub = await controller.request({ conversationId: id(9), action: 'status', selection: { workspaceId } })
  assert('status' in inSub && inSub.status.ok && !inSub.status.status.repository.atRoot && inSub.status.status.repository.prefix === 'sub')
  const second = await controller.request({ conversationId: id(9), action: 'status', selection: { workspaceId }, folderId: repoId })
  assert('status' in second && second.status.ok && second.status.status.repository.atRoot)
  assert.deepEqual(await controller.request({ conversationId: id(9), action: 'status', selection: { folderId: repoId }, folderId: plainId }), { error: 'La carpeta no está disponible o no tiene confianza.' })
  assert.deepEqual(await controller.request({ conversationId: id(9), action: 'status', selection: { folderId: id(9) } }), { error: 'La carpeta no está disponible o no tiene confianza.' })
  assert.deepEqual(await controller.request({ conversationId: id(9), action: 'push' }), { error: 'Solicitud de Git inválida.' })
  const branches = await controller.request({ conversationId: id(9), action: 'branches', selection: { folderId: repoId } })
  assert('branches' in branches && branches.branches.ok && branches.branches.branches.some(item => item.name === 'main' && item.current))
  const log = await controller.request({ conversationId: id(9), action: 'log', selection: { folderId: repoId }, limit: 5 })
  assert('log' in log && log.log.ok && log.log.commits[0]?.subject === 'inicio')
  await writeFile(path.join(sub, 's.txt'), 'uno\ndos\n'); await writeFile(path.join(sub, 'nuevo.txt'), 'n\n')
  const diff = await controller.request({ conversationId: id(9), action: 'diff', selection: { workspaceId }, mode: 'head' })
  assert('diff' in diff && diff.diff.ok && diff.diff.files[0]?.path === 's.txt' && diff.diff.untracked.includes('nuevo.txt') && diff.diff.patch.includes('+dos'))

  // Change notification: external edits and Git operations (as a PowerShell command would perform) wake the renderer.
  assert.deepEqual(await controller.request({ conversationId: id(9), action: 'watch', selection: { folderId: repoId } }), { watching: true })
  const wait = async (target: number) => { for (let i = 0; i < 60 && changes < target; i++) await delay(100); return changes }
  await delay(300)
  const before = changes
  await writeFile(path.join(repo, 'externo.txt'), 'x\n')
  assert(await wait(before + 1) > before, 'Una edición externa debe avisar')
  const afterEdit = changes
  await delay(300)
  git(repo, 'checkout', '-q', '-b', 'otra-rama')
  assert(await wait(afterEdit + 1) > afterEdit, 'Un cambio de rama debe avisar')
  const renamed = await controller.request({ conversationId: id(9), action: 'status', selection: { folderId: repoId } })
  assert('status' in renamed && renamed.status.ok && renamed.status.status.head.branch === 'otra-rama')
  // A subfolder session still hears about repository metadata kept above it.
  assert.deepEqual(await controller.request({ conversationId: id(9), action: 'watch', selection: { folderId: subId } }), { watching: true })
  await delay(300)
  const beforeSub = changes
  git(repo, 'checkout', '-q', 'main')
  assert(await wait(beforeSub + 1) > beforeSub, 'La rama de un repositorio superior debe avisar')
  assert.deepEqual(await controller.request({ action: 'unwatch' }), { watching: false })
  await delay(300)
  const stopped = changes
  await writeFile(path.join(repo, 'otro.txt'), 'y\n'); await delay(600)
  assert.equal(changes, stopped, 'Sin vigilancia no debe haber avisos')

  // Revoked folders stop answering.
  assert(folders.revoke(repoId))
  assert.deepEqual(await controller.request({ conversationId: id(9), action: 'status', selection: { folderId: repoId } }), { error: 'La carpeta no está disponible o no tiene confianza.' })
  console.log('E4.3.2: IPC de Git (validación, respuestas tipadas, subcarpetas, entornos, avisos de cambios y revocación) OK.')
} finally {
  watcher.stop(); service.close()
  await rm(base, { recursive: true, force: true }).catch(() => {})
}
