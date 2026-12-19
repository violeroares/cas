import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDatabase } from '../electron/database'
import { effectiveScopes } from '../electron/effective-scopes'
import { executionGrants, explicitGrant } from '../electron/execution-grants'
import { executionProtection } from '../electron/execution-protection'
import { resolveGitExecutable } from '../electron/git-executable'
import { localFolders } from '../electron/local-folders'
import { sessionClosing } from '../electron/session-close'
import { workspaces } from '../electron/workspaces'
import { worktreeLifecycle } from '../electron/worktree-lifecycle'
import { worktreeLinks } from '../electron/worktree-links'
import { worktreeService } from '../electron/worktree-service'

const gitExe = resolveGitExecutable()
assert(gitExe, 'Las pruebas necesitan Git instalado.')
const base = await realpath(await mkdtemp(path.join(tmpdir(), 'cas-worktree-lifecycle-test-')))
const profile = path.join(base, 'cas-private-profile')
await mkdir(profile)
let db = openDatabase(profile)
const protection = executionProtection(profile)
let links = worktreeLinks(db)
const service = worktreeService(protection, () => links)
const folders = localFolders(db)
const spaces = workspaces(db, folders)
const identity = { GIT_AUTHOR_NAME: 'CAS', GIT_AUTHOR_EMAIL: 'cas@example.invalid', GIT_COMMITTER_NAME: 'CAS', GIT_COMMITTER_EMAIL: 'cas@example.invalid' }
const git = (cwd: string, ...args: string[]) => execFileSync(gitExe!, ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...identity }, stdio: ['ignore', 'pipe', 'pipe'] })

const released: string[] = []
let busyDirectory = ''
let interrupt = ''
const lifecycle = worktreeLifecycle({ links: () => links, service: () => service, busy: directory => directory === busyDirectory,
  released: directory => { released.push(directory) }, step: name => { if (name === interrupt) { interrupt = ''; throw new Error('interrupción en ' + name) } } })

let counter = 0
const conversation = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
async function repo(name: string) {
  const dir = path.join(base, name); await mkdir(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'core.autocrlf', 'false')
  writeFileSync(path.join(dir, 'README.md'), 'inicial\n'); writeFileSync(path.join(dir, 'borrar.txt'), 'x\n'); writeFileSync(path.join(dir, '.gitignore'), '.env\n')
  git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'inicial')
  const picked = await folders.select(async () => dir, async () => true); assert('folder' in picked)
  return { dir, folderId: picked.folder.selection.folderId }
}
type Repo = Awaited<ReturnType<typeof repo>>
async function session(on: Repo) {
  const created = await service.create({ folderId: on.folderId, path: on.dir }, 'main')
  const id = conversation()
  links.bind(id, [{ folderId: on.folderId, worktreeId: created.worktree.id, relativePath: '' }])
  return { id, record: created.worktree }
}
const current = (id: string) => links.get(links.bindings(id)[0]!.worktreeId)!
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD').trim()
const branchOf = (dir: string) => git(dir, 'branch', '--show-current').trim()
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), 'utf8')
const commit = (dir: string, file: string) => { writeFileSync(path.join(dir, file), file + '\n'); git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', file) }
/** What the tools of a run hold: the verification of the assignment they were built for. */
async function assignment(id: string, on: Repo) {
  const { scopes } = await effectiveScopes(id, await spaces.bindLocalFileScopes({ folderIds: [on.folderId] }), links)
  return () => scopes[0]!.verify()
}
const unavailable = (id: string, on: Repo) => assert.rejects(links.resolve(id, [{ folderId: on.folderId, path: on.dir }]))

try {
  // ---- Release and recover the same directory: detached, branch kept, no notice ----
  const r = await repo('uno')
  const a = await session(r)
  commit(a.record.path, 'trabajo-a.txt')
  const tip = head(a.record.path)
  const stale = await assignment(a.id, r)
  assert.deepEqual(await lifecycle.release(a.id), { released: true })
  assert(existsSync(a.record.path) && branchOf(a.record.path) === '' && links.get(a.record.id)!.state === 'kept', 'La carpeta queda en disco, desacoplada y libre')
  assert.equal(git(r.dir, 'rev-parse', a.record.branch).trim(), tip, 'La rama se conserva')
  assert(released.includes(a.record.path), 'Se revocan las autorizaciones del directorio')
  await unavailable(a.id, r)
  await assert.rejects(stale(), 'Las herramientas de la asignación anterior dejan de funcionar')
  assert.equal(await lifecycle.recover(a.id), undefined, 'Vuelve a su carpeta sin aviso')
  assert.equal(current(a.id).id, a.record.id); assert.equal(branchOf(a.record.path), a.record.branch); assert.equal(head(a.record.path), tip)
  await assert.rejects(stale(), 'Ni siquiera al volver a la misma carpeta')

  // ---- Changes: listed, discarded only with the fingerprint of exactly what is there ----
  writeFileSync(path.join(a.record.path, 'README.md'), 'cambiado\n'); await rm(path.join(a.record.path, 'borrar.txt'))
  await mkdir(path.join(a.record.path, 'dir'), { recursive: true }); writeFileSync(path.join(a.record.path, 'dir', 'nuevo ñ.txt'), 'n\n')
  const preview = await lifecycle.preview(a.id)
  assert.deepEqual(preview.files.map(file => file.status + ' ' + file.path).sort(), ['deleted borrar.txt', 'modified README.md', 'new dir/nuevo ñ.txt'])
  const without = await lifecycle.release(a.id)
  assert('changed' in without && without.changed.total === 3)
  writeFileSync(path.join(a.record.path, 'README.md'), 'cambiado otra vez\n')
  const outdated = await lifecycle.release(a.id, preview.fingerprint)
  assert('changed' in outdated && outdated.changed.fingerprint !== preview.fingerprint, 'Lo que cambió después de mostrarse se vuelve a confirmar')
  assert.equal(read(a.record.path, 'README.md'), 'cambiado otra vez\n'); assert.equal(read(a.record.path, 'dir/nuevo ñ.txt'), 'n\n')
  assert.deepEqual(await lifecycle.release(a.id, outdated.changed.fingerprint), { released: true })
  assert.equal(read(a.record.path, 'README.md'), 'inicial\n'); assert(existsSync(path.join(a.record.path, 'borrar.txt'))); assert(!existsSync(path.join(a.record.path, 'dir')))
  assert.equal(read(r.dir, 'README.md'), 'inicial\n', 'El repositorio Local no se toca')

  // ---- A new session reuses the released directory with its own branch; the first one moves and is told ----
  const b = conversation()
  const claimed = await lifecycle.claim(b, a.record.repoKey, 'main')
  assert(claimed && claimed.id === a.record.id && claimed.branch !== a.record.branch, 'Se recicla la carpeta con una rama nueva')
  links.bind(b, [{ folderId: r.folderId, worktreeId: claimed.id, relativePath: '' }])
  await unavailable(a.id, r)
  const moved = await lifecycle.recover(a.id)
  assert(moved && moved.from === a.record.path && moved.to !== a.record.path)
  assert.equal(branchOf(moved.to), a.record.branch); assert.equal(head(moved.to), tip); assert(links.checkout(a.id)!.notice!.includes(moved.to))
  assert.equal(branchOf(a.record.path), claimed.branch, 'La otra sesión no cambia')

  // ---- Ignored files: the directory waits for its own session ----
  const i = await repo('ignorados')
  const c = await session(i)
  writeFileSync(path.join(c.record.path, '.env'), 'SECRETO=1\n')
  assert.deepEqual(await lifecycle.release(c.id), { released: true, retained: 'ignored' })
  assert.equal(await lifecycle.claim(conversation(), c.record.repoKey, 'main'), undefined, 'No se comparte')
  assert.equal(await lifecycle.recover(c.id), undefined)
  assert.equal(current(c.id).id, c.record.id); assert.equal(read(c.record.path, '.env'), 'SECRETO=1\n')

  // ---- Commits without a branch are kept by an internal reference ----
  git(c.record.path, 'switch', '-q', '--detach'); commit(c.record.path, 'sin-rama.txt')
  const detached = head(c.record.path)
  await lifecycle.release(c.id)
  assert.equal(git(i.dir, 'rev-parse', `refs/cas/saved/${c.id}/${detached}`).trim(), detached)
  assert.equal(links.checkout(c.id)!.savedRef, `refs/cas/saved/${c.id}/${detached}`)
  await lifecycle.recover(c.id)
  assert.equal(head(current(c.id).path), detached)

  // ---- Missing directory: recovered elsewhere with the same commit, never in the repository itself ----
  const m = await repo('ausente')
  const d = await session(m)
  commit(d.record.path, 'd.txt')
  const dTip = head(d.record.path)
  await rm(d.record.path, { recursive: true, force: true })
  const recovered = await lifecycle.recover(d.id)
  assert(recovered && recovered.to !== d.record.path && recovered.to !== m.dir)
  assert.equal(head(recovered.to), dTip); assert.equal(branchOf(recovered.to), d.record.branch); assert.equal(branchOf(m.dir), 'main')

  // ---- The branch is elsewhere or gone: stop, touch nothing ----
  await lifecycle.release(d.id)
  git(m.dir, 'switch', '-q', d.record.branch)
  await assert.rejects(lifecycle.recover(d.id), /en uso en otro directorio/)
  git(m.dir, 'switch', '-q', 'main'); git(m.dir, 'branch', '-q', '-m', d.record.branch, 'renombrada')
  await assert.rejects(lifecycle.recover(d.id), /ya no existe/)
  git(m.dir, 'branch', '-q', '-m', 'renombrada', d.record.branch)
  await lifecycle.recover(d.id)

  // ---- What cannot be released safely stays exactly as it is ----
  const k = await repo('bloqueos')
  const e = await session(k)
  writeFileSync(path.join(e.record.path, 'pendiente.txt'), 'p\n')
  busyDirectory = e.record.path
  assert.deepEqual(await lifecycle.release(e.id), { released: false, blocked: 'processes' }); busyDirectory = ''
  git(e.record.path, 'update-index', '--assume-unchanged', 'README.md')
  assert.deepEqual(await lifecycle.release(e.id), { released: false, blocked: 'hidden' })
  git(e.record.path, 'update-index', '--no-assume-unchanged', 'README.md')
  const outside = path.join(base, 'fuera'); await mkdir(outside); writeFileSync(path.join(outside, 'importante.txt'), 'i\n')
  await symlink(outside, path.join(e.record.path, 'enlace'), 'junction')
  const linkedResult = await lifecycle.release(e.id, (await lifecycle.preview(e.id)).fingerprint)
  assert('blocked' in linkedResult || 'changed' in linkedResult)
  assert.equal(read(outside, 'importante.txt'), 'i\n', 'Nunca se borra a través de un enlace')
  await rm(path.join(e.record.path, 'enlace'), { recursive: true, force: true })
  const admin = read(e.record.path, '.git').replace('gitdir: ', '').trim()
  writeFileSync(path.join(admin, 'MERGE_HEAD'), head(e.record.path) + '\n')
  assert.deepEqual(await lifecycle.release(e.id), { released: false, blocked: 'in-progress' })
  await rm(path.join(admin, 'MERGE_HEAD'))
  assert.equal(read(e.record.path, 'pendiente.txt'), 'p\n'); assert.equal(links.get(e.record.id)!.state, 'active'); assert.equal(branchOf(e.record.path), e.record.branch)

  // ---- Interruptions: every step can be repeated without losing the branch ----
  const x = await repo('cortes')
  const f = await session(x)
  commit(f.record.path, 'f.txt')
  const fTip = head(f.record.path)
  writeFileSync(path.join(f.record.path, 'tmp.txt'), 't\n')
  interrupt = 'discarded'
  await assert.rejects(lifecycle.release(f.id, (await lifecycle.preview(f.id)).fingerprint), /interrupción/)
  interrupt = 'detached'
  await assert.rejects(lifecycle.release(f.id), /interrupción/)
  assert.equal(links.checkout(f.id)!.pending, true)
  assert.equal(await lifecycle.recover(f.id), undefined)
  assert.equal(branchOf(f.record.path), f.record.branch); assert.equal(head(f.record.path), fTip)
  interrupt = 'detached'
  await assert.rejects(lifecycle.release(f.id), /interrupción/)
  assert.deepEqual(await lifecycle.release(f.id), { released: true })
  assert.equal(links.checkout(f.id)!.branch, f.record.branch, 'No se pierde la rama por cortar a mitad')
  for (const step of ['reserved', 'checked-out']) {
    interrupt = step
    await assert.rejects(lifecycle.recover(f.id), /interrupción/)
    await lifecycle.recover(f.id)
    assert.equal(branchOf(current(f.id).path), f.record.branch); assert.equal(head(current(f.id).path), fTip)
    await lifecycle.release(f.id)
  }

  // ---- Closing sessions ----
  const forgotten: string[] = [], unknown = new Set<string>(), running = new Set<string>()
  const closing = sessionClosing({ lifecycle, links: () => links, closeProcesses: async () => {},
    code: () => ({ running: id => running.has(id), hold: async () => () => {}, unresolved: async id => unknown.has(id), forget: async id => { forgotten.push(id) } }) })
  const y = await repo('cierre')
  const g = await session(y)
  running.add(g.id)
  assert.deepEqual(await closing.close(g.id, 'archive'), { done: true, retained: 'processes' })
  assert.equal(links.get(g.record.id)!.state, 'active'); running.clear()
  writeFileSync(path.join(g.record.path, 'quedan.txt'), 'q\n'); unknown.add(g.id)
  assert.equal((await closing.preview(g.id)).blocked, 'unknown-operations')
  assert.deepEqual(await closing.close(g.id, 'archive'), { done: true, retained: 'unknown-operations' })
  assert.equal(read(g.record.path, 'quedan.txt'), 'q\n'); assert.equal(forgotten.length, 0, 'Archivar no borra el historial')
  assert.deepEqual(await closing.close(g.id, 'delete'), { done: true, retained: 'unknown-operations' })
  assert.deepEqual(forgotten, [g.id]); assert.equal(links.bindings(g.id).length, 0)
  assert.equal(links.get(g.record.id)!.retained, 'unknown-operations'); assert.equal(links.get(g.record.id)!.owner, g.id, 'Queda registrado con su sesión de origen')
  assert.equal(await lifecycle.claim(conversation(), g.record.repoKey, 'main'), undefined)
  const h = await session(y)
  writeFileSync(path.join(h.record.path, 'descartar.txt'), 'd\n')
  const asked = await closing.close(h.id, 'delete')
  assert(!asked.done && asked.preview.total === 1 && links.bindings(h.id).length === 1)
  assert.deepEqual(await closing.close(h.id, 'delete', asked.preview.fingerprint), { done: true })
  assert.equal(links.checkout(h.id), undefined); assert(existsSync(h.record.path) && !existsSync(path.join(h.record.path, 'descartar.txt')))
  assert.equal(git(y.dir, 'rev-parse', '--verify', h.record.branch).trim().length, 40, 'La rama no se elimina')

  // ---- Saved authorizations of a released directory end; the rest stay ----
  const grants = executionGrants()
  const grant = (cwd: string, signature: string) => grants.add(explicitGrant({ scope: 'session', sessionId: h.id, folderId: y.folderId, identity: 'i', signature, fingerprint: 'a'.repeat(64), cwd }))
  grant(path.join(h.record.path, 'sub'), 'una'); grant(y.dir, 'otra')
  grants.revokeWithin(h.record.path)
  assert.deepEqual(grants.list().map(item => item.signature), ['otra'])

  // ---- Migration of an existing profile: records converted, disk untouched ----
  const z = await repo('migracion')
  const n = await session(z)
  writeFileSync(path.join(n.record.path, 'intacto.txt'), 'i\n')
  db.exec('DROP TABLE session_checkouts; ALTER TABLE worktrees DROP COLUMN owner; ALTER TABLE worktrees DROP COLUMN generation; ALTER TABLE worktrees DROP COLUMN retained; PRAGMA user_version = 14')
  db.close(); db = openDatabase(profile); links = worktreeLinks(db)
  assert.equal(links.owner(n.record.id), n.id); assert.equal(links.checkout(n.id)!.branch, n.record.branch); assert.equal(read(n.record.path, 'intacto.txt'), 'i\n')
  await links.resolve(n.id, [{ folderId: z.folderId, path: z.dir }])

  console.log('E4.4.7: liberar, reciclar, recuperar, proteger, interrumpir, cerrar sesiones y migrar OK.')
} finally {
  db.close()
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
