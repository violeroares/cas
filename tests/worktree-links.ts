import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDatabase } from '../electron/database'
import { executionProtection } from '../electron/execution-protection'
import { localExecutionService } from '../electron/local-execution'
import { localFolders } from '../electron/local-folders'
import { workspaces } from '../electron/workspaces'
import { branchCoherence, validRelativePath, WorktreeUnavailableError, worktreeLinks, type WorktreeState } from '../electron/worktree-links'

const base = await mkdtemp(path.join(tmpdir(), 'cas-worktree-links-test-'))
const profile = path.join(base, 'cas-private-profile')
await mkdir(profile)
let db = openDatabase(profile)
let tick = 1000
let links = worktreeLinks(db, () => ++tick)

try {
  const folders = localFolders(db)
  const pick = async (name: string) => {
    const dir = path.join(base, name); await mkdir(dir, { recursive: true })
    const result = await folders.select(async () => dir, async () => true); assert('folder' in result)
    return { id: result.folder.selection.folderId, dir }
  }
  const repoA = await pick('repo-a'), repoB = await pick('repo-b'), sub = await pick(path.join('repo-a', 'paquete'))

  // Schema: versioned migration, idempotent, and existing data survives a reopen of the previous schema.
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 15)
  assert.deepEqual((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('worktrees', 'session_worktrees') ORDER BY name").all() as { name: string }[]).map(row => row.name), ['session_worktrees', 'worktrees'])
  db.exec('DROP TABLE session_worktrees; DROP TABLE worktrees; PRAGMA user_version = 10')
  db.close(); db = openDatabase(profile); links = worktreeLinks(db, () => ++tick)
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 15)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM local_folders').get() as { n: number }).n, 3)

  // Local sessions: nothing linked, every folder resolves to itself and nothing is written.
  const before = JSON.stringify(links.list())
  assert.deepEqual(links.bindings('sesion-local'), [])
  assert.deepEqual(await links.resolve('sesion-local', [{ folderId: repoA.id, path: repoA.dir }, { folderId: repoB.id, path: repoB.dir }]),
    [{ folderId: repoA.id, path: repoA.dir, effectivePath: repoA.dir }, { folderId: repoB.id, path: repoB.dir, effectivePath: repoB.dir }])
  assert.equal(JSON.stringify(links.list()), before)

  // Intent is recorded before creation; states move only along permitted transitions.
  const dirA = path.join(repoA.dir, '.cas', 'worktrees', 'tarea-1')
  const wtA = links.register({ repoKey: path.join(repoA.dir, '.git'), sourceFolderId: repoA.id, path: dirA, branch: 'cas/tarea-1', baseRef: 'main' })
  assert.equal(wtA.state, 'creating'); assert.equal(wtA.baseCommit, null); assert.deepEqual(links.incomplete().map(item => item.id), [wtA.id])
  assert.throws(() => links.register({ repoKey: path.join(repoA.dir, '.git'), sourceFolderId: repoA.id, path: path.join(repoA.dir, 'otro'), branch: 'cas/tarea-1', baseRef: 'main' }), 'La rama de un worktree vivo es única por repositorio')
  assert.throws(() => links.register({ repoKey: 'k', sourceFolderId: repoA.id, path: dirA, branch: 'otra', baseRef: 'main' }), 'La ruta es única')
  assert.throws(() => links.register({ repoKey: 'k', sourceFolderId: repoA.id, path: 'relativa', branch: 'x', baseRef: 'main' }))
  assert.throws(() => links.register({ repoKey: 'k', sourceFolderId: 'no-es-uuid', path: dirA + '2', branch: 'x', baseRef: 'main' }))
  assert.throws(() => links.setState(wtA.id, 'active'), 'Activo exige el commit base')
  assert.equal(links.setState(wtA.id, 'active', 'creado', 'a'.repeat(40)).state, 'active')
  assert.equal(links.get(wtA.id)!.baseCommit, 'a'.repeat(40)); assert.deepEqual(links.incomplete(), [])
  assert.throws(() => links.setState(wtA.id, 'creating'), 'No se vuelve a creating')
  assert.throws(() => links.setState('inexistente', 'active'))

  // Path validation.
  for (const ok of ['', 'paquete', 'a/b/c']) assert(validRelativePath(ok), ok)
  for (const bad of ['..', '../x', 'a/../b', '/abs', 'C:/x', 'C:x', 'a\\b', 'a//b', './a', 'a/', 'a\0b', 5, undefined]) assert(!validRelativePath(bad), String(bad))

  // Binding: several folders of one repository share its worktree and keep their relative paths; a worktree has one owner.
  const conversation = '11111111-1111-4111-8111-111111111111'
  assert.throws(() => links.bind(conversation, []))
  assert.throws(() => links.bind(conversation, [{ folderId: repoA.id, worktreeId: wtA.id, relativePath: '../fuera' }]))
  assert.throws(() => links.bind(conversation, [{ folderId: repoA.id, worktreeId: wtA.id, relativePath: '' }, { folderId: repoA.id, worktreeId: wtA.id, relativePath: '' }]))
  assert.throws(() => links.bind(conversation, [{ folderId: repoA.id, worktreeId: '22222222-2222-4222-8222-222222222222', relativePath: '' }]))
  assert.deepEqual(links.bindings(conversation), [], 'Una vinculación inválida no deja rastros')
  links.bind(conversation, [{ folderId: repoA.id, worktreeId: wtA.id, relativePath: '' }, { folderId: sub.id, worktreeId: wtA.id, relativePath: 'paquete' }])
  assert.throws(() => links.bind(conversation, [{ folderId: repoB.id, worktreeId: wtA.id, relativePath: '' }]), 'Una sesión no se vincula dos veces')
  assert.throws(() => links.bind('33333333-3333-4333-8333-333333333333', [{ folderId: repoA.id, worktreeId: wtA.id, relativePath: '' }]), 'El worktree ya tiene dueño')
  assert.equal(links.owner(wtA.id), conversation)

  // Two repositories keep independent worktrees, each with its own base branch.
  const wtB = links.register({ repoKey: path.join(repoB.dir, '.git'), sourceFolderId: repoB.id, path: path.join(repoB.dir, '.cas', 'worktrees', 'tarea-1'), branch: 'cas/tarea-1', baseRef: 'trunk' })
  assert.equal(wtB.baseRef, 'trunk'); assert.notEqual(wtB.repoKey, wtA.repoKey)

  // Restart of Main: the links, states and diagnostics come back exactly from SQLite.
  const snapshot = JSON.stringify({ list: links.list(), bindings: links.bindings(conversation), owner: links.owner(wtA.id) })
  db.close(); db = openDatabase(profile); links = worktreeLinks(db, () => ++tick)
  assert.equal(JSON.stringify({ list: links.list(), bindings: links.bindings(conversation), owner: links.owner(wtA.id) }), snapshot)

  // Effective directory: worktree root plus the folder's relative path.
  await mkdir(path.join(dirA, 'paquete'), { recursive: true })
  assert.deepEqual(await links.resolve(conversation, [{ folderId: repoA.id, path: repoA.dir }, { folderId: sub.id, path: sub.dir }, { folderId: repoB.id, path: repoB.dir }]), [
    { folderId: repoA.id, path: repoA.dir, effectivePath: dirA, worktreeId: wtA.id },
    { folderId: sub.id, path: sub.dir, effectivePath: path.join(dirA, 'paquete'), worktreeId: wtA.id },
    { folderId: repoB.id, path: repoB.dir, effectivePath: repoB.dir }])

  // Unusable worktrees stop the session with a distinct, explicit state and never fall back to the original repository.
  const expectUnavailable = async (state: WorktreeState | 'unsupported') => {
    await assert.rejects(links.resolve(conversation, [{ folderId: repoA.id, path: repoA.dir }]), (error: unknown) => error instanceof WorktreeUnavailableError && error.state === state && /No se usará la carpeta original/.test(error.message))
  }
  await rm(path.join(dirA, 'paquete'), { recursive: true })
  await assert.rejects(links.resolve(conversation, [{ folderId: sub.id, path: sub.dir }]), (error: unknown) => error instanceof WorktreeUnavailableError && error.state === 'missing')
  assert.equal(links.get(wtA.id)!.state, 'missing', 'La ausencia queda registrada')
  await expectUnavailable('missing')
  await mkdir(dirA, { recursive: true }); assert.equal(links.setState(wtA.id, 'active').state, 'active')
  assert.equal((await links.resolve(conversation, [{ folderId: repoA.id, path: repoA.dir }]))[0]!.effectivePath, dirA)
  for (const state of ['kept', 'cleanup-error'] as const) { links.setState(wtA.id, state, 'diagnóstico ' + state); await expectUnavailable(state); assert.equal(links.get(wtA.id)!.detail, 'diagnóstico ' + state); links.setState(wtA.id, 'active') }
  const wtC = links.register({ repoKey: 'c', sourceFolderId: repoB.id, path: path.join(base, 'wt-c'), branch: 'cas/c', baseRef: 'main' })
  links.bind('44444444-4444-4444-8444-444444444444', [{ folderId: repoB.id, worktreeId: wtC.id, relativePath: '' }])
  await assert.rejects(links.resolve('44444444-4444-4444-8444-444444444444', [{ folderId: repoB.id, path: repoB.dir }]), (error: unknown) => error instanceof WorktreeUnavailableError && error.state === 'creating')
  links.setState(wtC.id, 'removed'); assert.throws(() => links.setState(wtC.id, 'active', undefined, 'b'.repeat(40)), 'removed es terminal')
  await assert.rejects(links.resolve('44444444-4444-4444-8444-444444444444', [{ folderId: repoB.id, path: repoB.dir }]), (error: unknown) => error instanceof WorktreeUnavailableError && error.state === 'removed')
  links.register({ repoKey: 'c', sourceFolderId: repoB.id, path: path.join(base, 'wt-c2'), branch: 'cas/c', baseRef: 'main' }) // A removed worktree frees its branch name.

  // External branch changes are observed without rewriting what CAS expects.
  assert.equal(branchCoherence(links.get(wtA.id)!), 'unknown')
  assert.equal(branchCoherence(links.observeBranch(wtA.id, 'cas/tarea-1')), 'match')
  assert.equal(branchCoherence(links.observeBranch(wtA.id, 'main')), 'changed')
  assert.equal(branchCoherence(links.observeBranch(wtA.id, null)), 'detached')
  assert.equal(links.get(wtA.id)!.branch, 'cas/tarea-1'); assert.throws(() => links.observeBranch('inexistente', 'x'))

  // The execution service: Local sessions are unchanged; a linked session never runs in the original folder (here the registered directory is not a real worktree, so it stops; real ones are covered by effective-scopes).
  if (process.platform === 'win32') {
    const protection = executionProtection(profile)
    const execution = localExecutionService(protection, { worktrees: () => links })
    const baseline = localExecutionService(protection)
    const spaces = workspaces(db, localFolders(db))
    const select = { environmentId: 'local', mode: 'local-trusted' as const }
    const plain = await execution.prepare(spaces, 'local-1', { ...select, folderIds: [repoB.id] }); const same = await baseline.prepare(spaces, 'local-2', { ...select, folderIds: [repoB.id] })
    assert.deepEqual(plain.roots.map(root => root.path), same.roots.map(root => root.path)); assert.equal(plain.cwd, same.cwd)
    await execution.closeSession('local-1'); await baseline.closeSession('local-2')
    await assert.rejects(execution.prepare(spaces, conversation, { ...select, folderIds: [repoA.id, sub.id] }), /No se usará la carpeta original/)
    links.setState(wtA.id, 'missing', 'prueba'); await assert.rejects(execution.prepare(spaces, conversation, { ...select, folderIds: [repoA.id, sub.id] }), /ya no existe en el disco/)
    await execution.closeSession(conversation)
    await execution.shutdown?.()
    await baseline.shutdown?.()
  }
  console.log('E4.4.1: vinculaciones de worktree (migración, estados, reinicio, directorio efectivo y sesiones Local sin cambios) OK.')
} finally {
  db.close()
  await rm(base, { recursive: true, force: true })
}
