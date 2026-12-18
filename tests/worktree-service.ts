import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDatabase } from '../electron/database'
import { executionProtection } from '../electron/execution-protection'
import { resolveGitExecutable } from '../electron/git-executable'
import { localFolders } from '../electron/local-folders'
import { worktreeLinks } from '../electron/worktree-links'
import { WORKTREE_EXCLUDE_ENTRY, worktreeService, WorktreeServiceError, type CreationStep } from '../electron/worktree-service'

const gitExe = resolveGitExecutable()
assert(gitExe, 'Las pruebas necesitan Git instalado.')
const base = await realpath(await mkdtemp(path.join(tmpdir(), 'cas-worktree-service-test-')))
const profile = path.join(base, 'cas-private-profile')
await mkdir(profile)
const db = openDatabase(profile)
const protection = executionProtection(profile)
const links = worktreeLinks(db)
const service = worktreeService(protection, () => links)
const identity = { GIT_AUTHOR_NAME: 'CAS', GIT_AUTHOR_EMAIL: 'cas@example.invalid', GIT_COMMITTER_NAME: 'CAS', GIT_COMMITTER_EMAIL: 'cas@example.invalid' }
const git = (cwd: string, ...args: string[]) => execFileSync(gitExe!, ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...identity }, stdio: ['ignore', 'pipe', 'pipe'] })
const failsWith = async (work: Promise<unknown>, code: string) => assert.rejects(work, (error: unknown) => error instanceof WorktreeServiceError && error.code === code, code)
const folders = localFolders(db)
let counter = 0

async function repo(name = 'repo-' + ++counter, commits = true) {
  const dir = path.join(base, name); await mkdir(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  if (commits) { await writeFile(path.join(dir, 'README.md'), 'inicial\n'); git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'inicial') }
  const picked = await folders.select(async () => dir, async () => true); assert('folder' in picked)
  return { dir, folderId: picked.folder.selection.folderId, folder: { folderId: picked.folder.selection.folderId, path: dir } }
}
const common = (dir: string) => path.join(dir, '.git')
const worktreeList = (dir: string) => git(dir, 'worktree', 'list', '--porcelain')
const branches = (dir: string) => git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split(/\r?\n/).filter(Boolean).sort()
const excludeFile = (dir: string) => path.join(common(dir), 'info', 'exclude')
const lockFile = (dir: string) => path.join(common(dir), 'cas-worktrees.lock')

try {
  // ---- Creation: real worktree, unique branch, base commit, exclude, no hooks, main tree untouched ----
  const a = await repo()
  await writeFile(path.join(a.dir, 'sin-confirmar.txt'), 'trabajo local\n')
  await mkdir(path.join(common(a.dir), 'hooks'), { recursive: true })
  const marker = path.join(base, 'hook-ejecutado.txt')
  writeFileSync(path.join(common(a.dir), 'hooks', 'post-checkout'), `#!/bin/sh\necho ran > "${marker.replace(/\\/g, '/')}"\n`, { mode: 0o755 })
  const baseCommit = git(a.dir, 'rev-parse', 'main').trim()
  const first = await service.create(a.folder, 'main')
  assert.equal(first.worktree.state, 'active'); assert.equal(first.worktree.baseCommit, baseCommit); assert.equal(first.worktree.baseRef, 'main'); assert.equal(first.relativePath, '')
  assert(/^cas\/wt-[0-9a-f]{10}$/.test(first.worktree.branch)); assert.equal(first.worktree.path, path.join(a.dir, '.cas', 'worktrees', first.worktree.branch.slice(4)))
  assert(existsSync(path.join(first.worktree.path, 'README.md')), 'El worktree tiene los archivos de la base')
  assert(!existsSync(path.join(first.worktree.path, 'sin-confirmar.txt')), 'Los cambios locales no se heredan')
  assert.equal(git(first.worktree.path, 'rev-parse', 'HEAD').trim(), baseCommit); assert.equal(git(first.worktree.path, 'branch', '--show-current').trim(), first.worktree.branch)
  assert(!existsSync(marker), 'Los hooks del repositorio no se ejecutan en las escrituras de CAS')
  assert.equal(readFileSync(path.join(a.dir, 'sin-confirmar.txt'), 'utf8'), 'trabajo local\n'); assert.equal(git(a.dir, 'branch', '--show-current').trim(), 'main')
  assert.equal(git(a.dir, 'status', '--porcelain').trim(), '?? sin-confirmar.txt', '.cas/worktrees queda fuera del estado del proyecto')
  assert.equal(readFileSync(excludeFile(a.dir), 'utf8').split(/\r?\n/).filter(line => line === WORKTREE_EXCLUDE_ENTRY).length, 1)
  assert(!existsSync(lockFile(a.dir)), 'El bloqueo se libera')
  assert.equal(links.get(first.worktree.id)!.repoKey, common(a.dir))

  // Another creation: a different branch and directory; the exclude entry is not duplicated; existing exclude lines are kept.
  const second = await service.create(a.folder, 'main')
  assert.notEqual(second.worktree.branch, first.worktree.branch); assert.notEqual(second.worktree.path, first.worktree.path)
  assert.equal(readFileSync(excludeFile(a.dir), 'utf8').split(/\r?\n/).filter(line => line === WORKTREE_EXCLUDE_ENTRY).length, 1)

  // ---- .git/info/exclude: existing content (with and without final newline, CRLF) is never rewritten ----
  const b = await repo()
  await mkdir(path.dirname(excludeFile(b.dir)), { recursive: true })
  writeFileSync(excludeFile(b.dir), '# mío\r\n*.log\r\nsecreto.txt')
  await service.create(b.folder, 'main')
  assert.equal(readFileSync(excludeFile(b.dir), 'utf8'), `# mío\r\n*.log\r\nsecreto.txt\r\n${WORKTREE_EXCLUDE_ENTRY}\r\n`)
  const c = await repo()
  await mkdir(path.dirname(excludeFile(c.dir)), { recursive: true })
  writeFileSync(excludeFile(c.dir), '.cas/\n')
  await service.create(c.folder, 'main')
  assert.equal(readFileSync(excludeFile(c.dir), 'utf8'), '.cas/\n', 'Una exclusión equivalente ya existente no se modifica')

  // ---- Subfolders keep their relative path; invalid inputs are refused before anything is created ----
  const d = await repo()
  await mkdir(path.join(d.dir, 'paquetes', 'ui'), { recursive: true }); await writeFile(path.join(d.dir, 'paquetes', 'ui', 'x.txt'), 'x'); git(d.dir, 'add', '.'); git(d.dir, 'commit', '-q', '-m', 'ui')
  const nested = await folders.select(async () => path.join(d.dir, 'paquetes', 'ui'), async () => true); assert('folder' in nested)
  const viaSub = await service.create({ folderId: nested.folder.selection.folderId, path: path.join(d.dir, 'paquetes', 'ui') }, 'main')
  assert.equal(viaSub.relativePath, 'paquetes/ui'); assert(viaSub.worktree.path.startsWith(path.join(d.dir, '.cas', 'worktrees')))
  await failsWith(service.create({ folderId: nested.folder.selection.folderId, path: path.join(viaSub.worktree.path, 'paquetes', 'ui') }, 'main'), 'nested')
  git(d.dir, 'tag', 'etiqueta'); git(d.dir, 'branch', 'otra-rama')
  const before = links.list().length
  for (const bad of ['--orphan', '-x', 'no-existe', 'etiqueta', 'origin/main', 'a..b', '', 'con espacio', 'x'.repeat(300)]) await failsWith(service.create(d.folder, bad), 'invalid-base')
  const empty = await repo('vacio', false)
  await failsWith(service.create(empty.folder, 'main'), 'no-commits')
  const plain = path.join(base, 'no-repo'); await mkdir(plain)
  const plainFolder = await folders.select(async () => plain, async () => true); assert('folder' in plainFolder)
  await failsWith(service.create({ folderId: plainFolder.folder.selection.folderId, path: plain }, 'main'), 'not-a-repository')
  const bare = path.join(base, 'bare.git'); await mkdir(bare); git(bare, 'init', '-q', '--bare')
  await failsWith(service.create({ folderId: plainFolder.folder.selection.folderId, path: bare }, 'main'), 'not-a-repository')
  assert.equal(links.list().length, before, 'Las entradas inválidas no dejan registros')
  assert(!existsSync(path.join(d.dir, '.cas', 'unused')))

  // ---- Concurrency: parallel creations in one repository and across two service instances (a second "process") ----
  const e = await repo()
  const other = worktreeService(protection, () => links)
  const outcomes = await Promise.all([service.create(e.folder, 'main'), other.create(e.folder, 'main'), service.create(e.folder, 'main'), other.create(e.folder, 'main'), service.create(e.folder, 'main'), other.create(e.folder, 'main')])
  assert.equal(new Set(outcomes.map(item => item.worktree.branch)).size, 6); assert.equal(new Set(outcomes.map(item => item.worktree.path)).size, 6)
  assert(outcomes.every(item => item.worktree.state === 'active'))
  assert.equal(worktreeList(e.dir).split(/\r?\n/).filter(line => line.startsWith('worktree ')).length, 7)
  assert.equal(readFileSync(excludeFile(e.dir), 'utf8').split(/\r?\n/).filter(line => line === WORKTREE_EXCLUDE_ENTRY).length, 1)
  assert(!existsSync(lockFile(e.dir)))

  // A leftover lock of a process that no longer exists is taken over; one held by a live process makes the operation fail explicitly.
  writeFileSync(lockFile(e.dir), JSON.stringify({ pid: 2_000_000_000, at: Date.now(), startedAt: Date.now(), token: 'muerto' }))
  await service.create(e.folder, 'main'); assert(!existsSync(lockFile(e.dir)))
  writeFileSync(lockFile(e.dir), JSON.stringify({ pid: process.pid, startedAt: Math.round(Date.now() - process.uptime() * 1000), at: Date.now(), token: 'vivo' }))
  const busyBefore = links.list().length
  await failsWith(service.create(e.folder, 'main'), 'repository-busy')
  assert.equal(links.list().length, busyBefore, 'Sin bloqueo no se registra nada'); assert(existsSync(lockFile(e.dir)), 'El bloqueo de otro proceso vivo no se toca')
  await rm(lockFile(e.dir))

  // ---- All or nothing: a failure at any step leaves no trace and respects what was there before ----
  const f = await repo()
  git(f.dir, 'branch', 'ajena'); await mkdir(path.join(f.dir, '.claude', 'worktrees'), { recursive: true })
  const foreignPath = path.join(f.dir, '.claude', 'worktrees', 'ajeno')
  git(f.dir, 'worktree', 'add', '-q', '-b', 'claude/ajeno', foreignPath, 'main')
  await mkdir(path.dirname(excludeFile(f.dir)), { recursive: true }); writeFileSync(excludeFile(f.dir), '*.tmp\n')
  const snapshot = () => ({ branches: branches(f.dir), worktrees: worktreeList(f.dir), exclude: readFileSync(excludeFile(f.dir), 'utf8'), cas: existsSync(path.join(f.dir, '.cas')) })
  const untouched = snapshot()
  for (const step of ['registered', 'exclude', 'before-add', 'added', 'verified'] as CreationStep[]) {
    const failing = worktreeService(protection, () => links, { beforeStep: current => { if (current === step) throw new Error('fallo inyectado en ' + step) } })
    const known = new Set(links.list().map(item => item.id))
    await assert.rejects(failing.create(f.folder, 'main'), /fallo inyectado/)
    assert.deepEqual(snapshot(), untouched, 'Revertido por completo tras fallar en ' + step)
    const added = links.list().filter(item => !known.has(item.id)); assert.equal(added.length, 1)
    assert.equal(added[0]!.state, 'removed'); assert(/Creación revertida/.test(added[0]!.detail ?? ''))
    assert(existsSync(foreignPath), 'El worktree ajeno sigue ahí'); assert(branches(f.dir).includes('claude/ajeno') && branches(f.dir).includes('ajena'))
  }
  // After all those failures a normal creation still works and frees nothing it does not own.
  assert.equal((await service.create(f.folder, 'main')).worktree.state, 'active')

  // A real failure (".cas" is a file) is reported and leaves the file and the repository intact.
  const g = await repo()
  await writeFile(path.join(g.dir, '.cas'), 'no soy un directorio')
  await assert.rejects(service.create(g.folder, 'main'))
  assert.equal(readFileSync(path.join(g.dir, '.cas'), 'utf8'), 'no soy un directorio'); assert.deepEqual(branches(g.dir), ['main'])
  assert.equal(links.list().filter(item => item.sourceFolderId === g.folderId)[0]!.state, 'removed')

  // A rollback that cannot be complete (the new branch received a commit) keeps a recoverable record and the diagnostic, deleting nothing else.
  const h = await repo()
  const commitInside = worktreeService(protection, () => links, { beforeStep: step => {
    if (step !== 'added') return
    const wt = links.list().find(item => item.sourceFolderId === h.folderId && item.state === 'creating')!
    writeFileSync(path.join(wt.path, 'trabajo.txt'), 'importante'); git(wt.path, 'add', '.'); git(wt.path, 'commit', '-q', '-m', 'trabajo'); throw new Error('falla tras un commit')
  } })
  await failsWith(commitInside.create(h.folder, 'main'), 'cleanup-failed')
  const stuck = links.list().find(item => item.sourceFolderId === h.folderId)!
  assert.equal(stuck.state, 'cleanup-error'); assert(/rama/.test(stuck.detail ?? ''), stuck.detail ?? '')
  assert(branches(h.dir).includes(stuck.branch), 'La rama con commits se conserva'); assert(!existsSync(stuck.path), 'El directorio del worktree sí se retiró')

  // ---- Listing: managed worktrees with their live state, foreign ones read-only ----
  const listed = await service.list(f.dir)
  assert.equal(listed.repoKey, common(f.dir)); assert.equal(listed.managed.length, 1); assert.equal(listed.managed[0]!.live, 'present'); assert.equal(listed.managed[0]!.branch, listed.managed[0]!.record.branch)
  assert.deepEqual(listed.external.map(item => item.branch), ['claude/ajeno']); assert.equal(links.get(listed.managed[0]!.record.id)!.observedBranch, listed.managed[0]!.record.branch)
  const gone = listed.managed[0]!.record
  await rm(gone.path, { recursive: true, force: true })
  const afterLoss = await service.list(f.dir)
  assert.equal(afterLoss.managed[0]!.live, 'missing-directory'); assert.equal(afterLoss.managed[0]!.record.state, 'missing'); assert(branches(f.dir).includes(gone.branch), 'Perder el directorio no borra la rama')

  // ---- Prune: only CAS's own entries; a foreign worktree whose folder is gone is left exactly as it was ----
  await rm(foreignPath, { recursive: true, force: true })
  const outcomesPrune = await service.prune(f.dir)
  assert.deepEqual(outcomesPrune.map(item => [item.id, item.outcome]), [[gone.id, 'admin-removed']])
  assert(/prunable/.test(worktreeList(f.dir)) && worktreeList(f.dir).includes('claude/ajeno'), 'El worktree ajeno ausente no se poda'); assert(branches(f.dir).includes('claude/ajeno') && branches(f.dir).includes(gone.branch))
  assert.equal(links.get(gone.id)!.state, 'missing'); assert(!worktreeList(f.dir).includes(gone.branch), 'Se quitó solo el registro de Git del worktree propio')
  assert.deepEqual((await service.prune(f.dir)).map(item => item.outcome), ['unchanged'])
  git(f.dir, 'worktree', 'prune') // test cleanup of the foreign leftover

  // Interrupted creations: adoption and cleanup need evidence that the resources belong to the registered attempt (the record's id in the branch
  // reflog and in the worktree's lock reason), not just a matching name, path or commit. Without it nothing is adopted or deleted.
  const i = await repo()
  const register = (token: string, baseCommit: string) => { const record = links.register({ repoKey: common(i.dir), sourceFolderId: i.folderId, path: path.join(i.dir, '.cas', 'worktrees', 'wt-' + token), branch: 'cas/wt-' + token, baseRef: 'main' }); links.setState(record.id, 'creating', undefined, baseCommit); return links.get(record.id)! }
  const tip = git(i.dir, 'rev-parse', 'main').trim()
  const zero = '0'.repeat(40)
  const marked = (record: { id: string; branch: string }) => git(i.dir, 'update-ref', '--create-reflog', '-m', 'cas:' + record.id, 'refs/heads/' + record.branch, tip, zero)
  await mkdir(path.join(i.dir, '.cas', 'worktrees'), { recursive: true })
  const nothing = register('aaaaaaaaaa', tip)
  const onlyBranch = register('bbbbbbbbbb', tip); marked(onlyBranch)
  const complete = register('cccccccccc', tip); marked(complete); git(i.dir, 'worktree', 'add', '-q', '--lock', '--reason', 'cas:' + complete.id, complete.path, complete.branch)
  writeFileSync(path.join(complete.path, 'x.txt'), 'x')
  const sameNames = register('dddddddddd', tip); git(i.dir, 'branch', sameNames.branch, 'main'); git(i.dir, 'worktree', 'add', '-q', sameNames.path, sameNames.branch)
  writeFileSync(path.join(sameNames.path, 'x.txt'), 'x')
  const wrongMark = register('gggggggggg', tip); marked(wrongMark); git(i.dir, 'worktree', 'add', '-q', '--lock', '--reason', 'cas:otro-intento', wrongMark.path, wrongMark.branch)
  const plainBranch = register('hhhhhhhhhh', tip); git(i.dir, 'branch', plainBranch.branch, 'main')
  const reconciled = Object.fromEntries((await service.prune(i.dir)).map(item => [item.id, item.outcome]))
  assert.equal(reconciled[nothing.id], 'finalized'); assert.equal(links.get(nothing.id)!.state, 'removed')
  assert.equal(reconciled[onlyBranch.id], 'finalized'); assert(!branches(i.dir).includes(onlyBranch.branch), 'Una rama marcada y sin commits de una creación interrumpida se limpia')
  assert.equal(reconciled[complete.id], 'adopted'); assert.equal(links.get(complete.id)!.state, 'active'); assert(!/locked/.test(worktreeList(i.dir).split('\n\n').find(block => block.includes(complete.branch)) ?? ''), 'Se quita la marca de intento')
  assert(existsSync(path.join(complete.path, 'x.txt')), 'Adoptar no toca el contenido')
  assert.equal(reconciled[sameNames.id], 'inconsistent', 'Mismo nombre, ruta y commit pero sin la marca del intento: no se adopta'); assert.equal(links.get(sameNames.id)!.state, 'creating'); assert(existsSync(path.join(sameNames.path, 'x.txt')))
  assert.equal(reconciled[wrongMark.id], 'inconsistent', 'La marca de otro intento tampoco sirve'); assert(existsSync(wrongMark.path))
  assert.equal(reconciled[plainBranch.id], 'inconsistent', 'Una rama sin commits pero sin la marca de CAS no se borra'); assert(branches(i.dir).includes(plainBranch.branch))
  const markedAhead = register('eeeeeeeeee', tip); marked(markedAhead); git(i.dir, 'checkout', '-q', markedAhead.branch); writeFileSync(path.join(i.dir, 'f.txt'), 'f'); git(i.dir, 'add', '.'); git(i.dir, 'commit', '-q', '-m', 'f'); git(i.dir, 'checkout', '-q', 'main')
  const second2 = Object.fromEntries((await service.prune(i.dir)).map(item => [item.id, item.outcome]))
  assert.equal(second2[markedAhead.id], 'inconsistent', 'Una rama con commits propios no se borra aunque esté marcada'); assert(branches(i.dir).includes(markedAhead.branch))

  // The exclude rollback removes only what that attempt appended and keeps what anyone wrote before or after it.
  const x = await repo()
  await mkdir(path.dirname(excludeFile(x.dir)), { recursive: true }); writeFileSync(excludeFile(x.dir), '# mío\n')
  const interfering = worktreeService(protection, () => links, { beforeStep: step => { if (step === 'exclude') { appendFileSync(excludeFile(x.dir), 'escrito-por-otro.txt\n'); throw new Error('falla tras escritura externa') } } })
  await assert.rejects(interfering.create(x.folder, 'main'), /falla tras escritura externa/)
  assert.equal(readFileSync(excludeFile(x.dir), 'utf8'), '# mío\nescrito-por-otro.txt\n')
  const rewritten = 'reescrito por otro ' + 'y'.repeat(200) + '\n'
  const untouchedByRollback = worktreeService(protection, () => links, { beforeStep: step => { if (step === 'exclude') { writeFileSync(excludeFile(x.dir), rewritten); throw new Error('falla tras reescritura') } } })
  await assert.rejects(untouchedByRollback.create(x.folder, 'main'), /falla tras reescritura/)
  assert.equal(readFileSync(excludeFile(x.dir), 'utf8'), rewritten, 'Si el archivo ya no es el que CAS modificó, no se toca')

  // One repository reached through different spellings of its path (a junction, a different case) is still one queue and one lock.
  const y = await repo()
  const junction = path.join(base, 'enlace-a-repo'); await symlink(y.dir, junction, 'junction')
  const spellings = [y.dir, junction, y.dir.toUpperCase().replace(/^[A-Z]:/, drive => drive), junction]
  const viaSpellings = await Promise.all(spellings.flatMap(spelling => [service.create({ folderId: y.folderId, path: spelling }, 'main'), service.create({ folderId: y.folderId, path: spelling }, 'main')]))
  assert.equal(new Set(viaSpellings.map(item => item.worktree.repoKey)).size, 1); assert.equal(viaSpellings[0]!.worktree.repoKey, common(y.dir))
  assert.equal(new Set(viaSpellings.map(item => item.worktree.branch)).size, viaSpellings.length); assert(viaSpellings.every(item => item.worktree.path.startsWith(path.join(y.dir, '.cas', 'worktrees'))))
  assert(!existsSync(lockFile(y.dir)))

  // Git operations from outside CAS (which ignore its lock) running at the same time: Git's own locking keeps the repository consistent and every CAS
  // creation either finishes complete or leaves nothing behind.
  const z = await repo()
  await mkdir(path.join(z.dir, 'externos'), { recursive: true })
  const external = [1, 2, 3].map(n => new Promise<number | null>(resolve => execFile(gitExe!, ['worktree', 'add', '-q', '-b', 'externa-' + n, path.join(z.dir, 'externos', 'e' + n), 'main'], { cwd: z.dir, env: { ...process.env, ...identity } }, error => resolve(error ? 1 : 0))))
  const mixed = await Promise.allSettled([service.create(z.folder, 'main'), service.create(z.folder, 'main'), service.create(z.folder, 'main')])
  await Promise.all(external)
  const listing = worktreeList(z.dir)
  for (const result of mixed) {
    if (result.status === 'fulfilled') { assert(listing.includes(result.value.worktree.branch) && existsSync(result.value.worktree.path)) }
  }
  for (const record of links.list().filter(item => item.sourceFolderId === z.folderId && item.state !== 'active')) { assert.equal(record.state, 'removed'); assert(!existsSync(record.path) && !branches(z.dir).includes(record.branch)) }
  git(z.dir, 'fsck', '--no-dangling')

  // ---- Removal: only what CAS owns, never with changes unless asked, branches only on request and when integrated ----
  const j = await repo()
  git(j.dir, 'branch', 'ajena-integrada')
  const clean = (await service.create(j.folder, 'main')).worktree
  const keep = await service.remove(clean.id)
  assert.equal(keep.record.state, 'removed'); assert.equal(keep.branch, 'kept'); assert(!existsSync(clean.path)); assert(branches(j.dir).includes(clean.branch) && branches(j.dir).includes('ajena-integrada'))
  await failsWith(service.remove(clean.id), 'unknown-worktree')
  await failsWith(service.remove('00000000-0000-4000-8000-000000000000'), 'unknown-worktree')

  const dirty = (await service.create(j.folder, 'main')).worktree
  writeFileSync(path.join(dirty.path, 'README.md'), 'cambiado\n'); writeFileSync(path.join(dirty.path, 'nuevo.txt'), 'nuevo\n')
  await assert.rejects(service.remove(dirty.id), (error: unknown) => error instanceof WorktreeServiceError && error.code === 'dirty' && (error.details.files as string[]).length === 2)
  assert(existsSync(path.join(dirty.path, 'nuevo.txt')) && links.get(dirty.id)!.state === 'active', 'Nada se pierde sin permiso')
  const discarded = await service.remove(dirty.id, { discardChanges: true })
  assert.equal(discarded.record.state, 'removed'); assert(!existsSync(dirty.path))

  const bound = (await service.create(j.folder, 'main')).worktree
  links.bind('11111111-1111-4111-8111-111111111111', [{ folderId: j.folderId, worktreeId: bound.id, relativePath: '' }])
  await failsWith(service.remove(bound.id), 'bound-to-session'); assert(existsSync(bound.path))
  git(j.dir, 'worktree', 'lock', bound.path)
  await failsWith(service.remove(bound.id, { allowBound: true }), 'locked'); assert(existsSync(bound.path))
  git(j.dir, 'worktree', 'unlock', bound.path)
  assert.equal((await service.remove(bound.id, { allowBound: true })).record.state, 'removed')

  // Branch deletion: refused when it has its own unintegrated commits, done when integrated, and never for anything outside CAS's naming.
  const withWork = (await service.create(j.folder, 'main')).worktree
  writeFileSync(path.join(withWork.path, 'trabajo.txt'), 'trabajo'); git(withWork.path, 'add', '.'); git(withWork.path, 'commit', '-q', '-m', 'trabajo propio')
  const unintegrated = await service.remove(withWork.id, { deleteBranch: true })
  assert.equal(unintegrated.branch, 'kept-not-integrated'); assert.equal(unintegrated.unintegratedCommits, 1); assert(branches(j.dir).includes(withWork.branch))
  const merged = (await service.create(j.folder, 'main')).worktree
  writeFileSync(path.join(merged.path, 'listo.txt'), 'listo'); git(merged.path, 'add', '.'); git(merged.path, 'commit', '-q', '-m', 'listo'); git(j.dir, 'merge', '-q', '--ff-only', merged.branch)
  const integrated = await service.remove(merged.id, { deleteBranch: true })
  assert.equal(integrated.branch, 'deleted'); assert(!branches(j.dir).includes(merged.branch)); assert(branches(j.dir).includes('ajena-integrada') && branches(j.dir).includes(withWork.branch))

  // Records that do not point at CAS-owned resources are refused without touching them.
  const foreignWt = path.join(j.dir, '.claude', 'worktrees', 'otro'); await mkdir(path.dirname(foreignWt), { recursive: true })
  git(j.dir, 'worktree', 'add', '-q', '-b', 'claude/otro', foreignWt, 'main')
  const mislabeled = links.register({ repoKey: common(j.dir), sourceFolderId: j.folderId, path: foreignWt, branch: 'claude/otro', baseRef: 'main' }); links.setState(mislabeled.id, 'active', undefined, 'a'.repeat(40))
  await failsWith(service.remove(mislabeled.id, { discardChanges: true, deleteBranch: true }), 'not-managed')
  assert(existsSync(foreignWt) && branches(j.dir).includes('claude/otro'))
  const outside = links.register({ repoKey: common(j.dir), sourceFolderId: j.folderId, path: path.join(j.dir, 'src-importante'), branch: 'cas/wt-9999999999', baseRef: 'main' }); await mkdir(path.join(j.dir, 'src-importante')); links.setState(outside.id, 'active', undefined, 'a'.repeat(40))
  await failsWith(service.remove(outside.id, { discardChanges: true }), 'not-managed'); assert(existsSync(path.join(j.dir, 'src-importante')))
  assert((await service.prune(j.dir)).some(item => item.id === outside.id && item.outcome === 'inconsistent'), 'Prune tampoco toca rutas fuera de .cas/worktrees')

  // Inconsistent states are reported, not repaired by deleting: a folder Git no longer knows keeps its content.
  const k = await repo()
  const orphan = (await service.create(k.folder, 'main')).worktree
  await rm(path.join(common(k.dir), 'worktrees'), { recursive: true }); writeFileSync(path.join(orphan.path, 'mio.txt'), 'contenido')
  await failsWith(service.remove(orphan.id, { discardChanges: true }), 'inconsistent')
  assert.equal(readFileSync(path.join(orphan.path, 'mio.txt'), 'utf8'), 'contenido'); assert.equal(links.get(orphan.id)!.state, 'cleanup-error')
  // A worktree whose directory vanished is removed by dropping only its own administrative entry.
  const vanished = (await service.create(k.folder, 'main')).worktree
  await rm(vanished.path, { recursive: true, force: true })
  const lost = await service.remove(vanished.id); assert.equal(lost.record.state, 'removed'); assert(!worktreeList(k.dir).includes(vanished.branch)); assert(branches(k.dir).includes(vanished.branch))

  // Git unavailable is an explicit error, never a silent success.
  const noGit = worktreeService(protection, () => links, { executable: path.join(a.dir, 'git.exe') })
  await failsWith(noGit.create(a.folder, 'main'), 'git-unavailable')
  console.log('E4.4.2: servicio de worktrees (creación, concurrencia, reversión, listado, quitar, podar y protección de recursos ajenos) OK.')
} finally {
  db.close()
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
