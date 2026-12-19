import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { executionProtection } from '../electron/execution-protection'
import { resolveGitExecutable } from '../electron/git-executable'
import { GIT_LIMITS, gitService, type GitResult } from '../electron/git-service'
import type { WorkspaceFolderScope } from '../electron/workspaces'
import { branchChangeRequest, canChangeBranch, otherSessionRunning, selectableBranches, sessionFolderIds } from '../src/git-branch'
import type { GitStatus } from '../src/git-contract'
import type { WorkspaceRecord } from '../src/environment-contract'
import type { Conv } from '../src/types'

try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { console.log('E4.3.1: Git no está instalado; se omite el servicio Git.'); process.exit(0) }

const base = await realpath(await mkdtemp(path.join(tmpdir(), 'cas-git-service-test-')))
const privateProfile = path.join(base, 'cas-private-profile')
await mkdir(privateProfile)
const protection = executionProtection(privateProfile)
const service = gitService(protection)
const identity = { GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'prueba@example.invalid', GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'prueba@example.invalid' }
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, env: { ...process.env, ...identity }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const revoked = new Set<string>()
const scopeFor = (dir: string): WorkspaceFolderScope => ({ root: { folderId: dir, path: dir, identity: 'test', revision: 1 },
  async verify() { if (revoked.has(dir)) throw new Error('Carpeta revocada.') } })
async function repo(name: string, commit = true) {
  const dir = path.join(base, name)
  await mkdir(dir)
  git(dir, 'init', '-q', '-b', 'main')
  if (commit) { await writeFile(path.join(dir, 'a.txt'), 'uno\n'); git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'Primer commit') }
  return dir
}
function ok<T>(result: GitResult<T>): asserts result is { ok: true } & T { assert.equal(result.ok, true, 'Se esperaba éxito: ' + JSON.stringify(result)) }
const exists = async (file: string) => { try { await stat(file); return true } catch { return false } }

try {
  // Folders without Git, missing Git and unsupported repositories.
  const plain = path.join(base, 'plain'); await mkdir(plain)
  assert.deepEqual(await service.detect(scopeFor(plain)), { ok: false, reason: 'not-repository' })
  assert.deepEqual(await service.status(scopeFor(plain)), { ok: false, reason: 'not-repository' })
  assert.deepEqual(await gitService(protection, { executable: 'git-que-no-existe' }).status(scopeFor(plain)), { ok: false, reason: 'git-unavailable' })
  const bare = path.join(base, 'bare.git'); await mkdir(bare); git(bare, 'init', '-q', '--bare')
  assert.deepEqual(await service.detect(scopeFor(bare)), { ok: false, reason: 'unsupported-repository' })

  // Clean repository: branch, commit, history, branches.
  const main = await repo('main')
  const detected = await service.detect(scopeFor(main)); ok(detected)
  assert.deepEqual(detected.repository, { atRoot: true, prefix: '' })
  const clean = await service.status(scopeFor(main)); ok(clean)
  const hash = git(main, 'rev-parse', 'HEAD').trim()
  assert.deepEqual(clean.status.head, { branch: 'main', detached: false, commit: hash, unborn: false })
  assert.equal(clean.status.clean, true); assert.equal(clean.status.upstream, null); assert.equal(clean.status.ahead, null); assert.deepEqual(clean.status.changes, [])
  const history = await service.log(scopeFor(main)); ok(history)
  assert.equal(history.commits.length, 1)
  assert.deepEqual({ ...history.commits[0], date: undefined }, { hash, shortHash: hash.slice(0, history.commits[0]!.shortHash.length), author: 'Prueba', date: undefined, subject: 'Primer commit' })
  assert(!Number.isNaN(Date.parse(history.commits[0]!.date)))
  git(main, 'branch', 'feature/uno')
  const branches = await service.branches(scopeFor(main)); ok(branches)
  assert.deepEqual(branches.branches.map(item => [item.name, item.current, item.remote]).sort(), [['feature/uno', false, false], ['main', true, false]])
  for (let i = 0; i < 120; i++) await writeFile(path.join(main, 'a.txt'), 'uno\n' + i + '\n').then(() => git(main, 'commit', '-q', '-am', 'c' + i))
  const limited = await service.log(scopeFor(main), { limit: 5 }); ok(limited); assert.equal(limited.commits.length, 5); assert.equal(limited.commits[0]!.subject, 'c119')
  assert.equal((await service.log(scopeFor(main), { limit: 100000 }) as { commits: unknown[] }).commits.length, GIT_LIMITS.maxCommits)
  assert.equal((await service.log(scopeFor(main), { limit: -3 }) as { commits: unknown[] }).commits.length, GIT_LIMITS.defaultCommits)

  // Changes: modified, staged, deleted, renamed, untracked, with spaces and non-ASCII names.
  const dirty = await repo('dirty')
  await writeFile(path.join(dirty, 'b.txt'), 'dos\n'); await writeFile(path.join(dirty, 'viejo nombre.txt'), 'contenido estable de prueba\n'); await writeFile(path.join(dirty, 'gone.txt'), 'x\n')
  git(dirty, 'add', '.'); git(dirty, 'commit', '-q', '-m', 'Más archivos')
  await writeFile(path.join(dirty, 'a.txt'), 'uno\nmodificado\n')
  await writeFile(path.join(dirty, 'staged.txt'), 'nuevo\n'); git(dirty, 'add', 'staged.txt')
  await rm(path.join(dirty, 'gone.txt'))
  await rename(path.join(dirty, 'viejo nombre.txt'), path.join(dirty, 'nuevo ñandú.txt')); git(dirty, 'add', '-A', 'viejo nombre.txt', 'nuevo ñandú.txt')
  await writeFile(path.join(dirty, 'sin seguimiento.txt'), 'u\n')
  const state = await service.status(scopeFor(dirty)); ok(state)
  const byPath = Object.fromEntries(state.status.changes.map(change => [change.path, change]))
  assert.deepEqual(byPath['a.txt'], { path: 'a.txt', kind: 'modified', staged: null, unstaged: 'modified' })
  assert.deepEqual(byPath['staged.txt'], { path: 'staged.txt', kind: 'added', staged: 'added', unstaged: null })
  assert.deepEqual(byPath['gone.txt'], { path: 'gone.txt', kind: 'deleted', staged: null, unstaged: 'deleted' })
  assert.deepEqual(byPath['nuevo ñandú.txt'], { path: 'nuevo ñandú.txt', from: 'viejo nombre.txt', kind: 'renamed', staged: 'renamed', unstaged: null })
  assert.deepEqual(byPath['sin seguimiento.txt'], { path: 'sin seguimiento.txt', kind: 'untracked', staged: null, unstaged: 'untracked' })
  assert.equal(state.status.clean, false); assert.equal(state.status.conflicts, 0)

  // Status must not write into the repository (no index refresh, no locks).
  const indexHash = async (dir: string) => createHash('sha256').update(await readFile(path.join(dir, '.git', 'index'))).digest('hex')
  const stale = await repo('stale')
  await utimes(path.join(stale, 'a.txt'), new Date(2001, 1, 1), new Date(2001, 1, 1))
  const before = await indexHash(stale)
  ok(await service.status(scopeFor(stale))); ok(await service.diff(scopeFor(stale)))
  assert.equal(await indexHash(stale), before)
  assert(!await exists(path.join(stale, '.git', 'index.lock')))

  // Conflicts.
  const merge = await repo('merge')
  git(merge, 'checkout', '-q', '-b', 'otra'); await writeFile(path.join(merge, 'a.txt'), 'otra\n'); git(merge, 'commit', '-q', '-am', 'otra')
  git(merge, 'checkout', '-q', 'main'); await writeFile(path.join(merge, 'a.txt'), 'main\n'); git(merge, 'commit', '-q', '-am', 'main')
  try { git(merge, 'merge', 'otra') } catch { /* Conflict expected. */ }
  const conflicted = await service.status(scopeFor(merge)); ok(conflicted)
  assert.equal(conflicted.status.conflicts, 1)
  assert.deepEqual(conflicted.status.changes.map(change => [change.path, change.kind]), [['a.txt', 'unmerged']])
  assert.equal(conflicted.status.operation, 'merge')
  // Unfinished operations are reported even without conflicts (E4.3.4), and cleared once finished or aborted.
  const quiet = await repo('operaciones')
  git(quiet, 'checkout', '-q', '-b', 'lado'); await writeFile(path.join(quiet, 'b.txt'), 'lado\n'); git(quiet, 'add', '.'); git(quiet, 'commit', '-q', '-m', 'lado')
  git(quiet, 'checkout', '-q', 'main')
  const operation = async () => { const result = await service.status(scopeFor(quiet)); ok(result); return result.status }
  assert.equal((await operation()).operation, null)
  git(quiet, 'merge', '--no-commit', '--no-ff', 'lado')
  const pendingMerge = await operation(); assert.equal(pendingMerge.operation, 'merge'); assert.equal(pendingMerge.conflicts, 0)
  git(quiet, 'merge', '--abort'); assert.equal((await operation()).operation, null)
  git(quiet, 'bisect', 'start'); assert.equal((await operation()).operation, 'bisect'); git(quiet, 'bisect', 'reset'); assert.equal((await operation()).operation, null)
  const rebasing = await repo('rebase')
  git(rebasing, 'checkout', '-q', '-b', 'otra'); await writeFile(path.join(rebasing, 'a.txt'), 'otra\n'); git(rebasing, 'commit', '-q', '-am', 'otra')
  git(rebasing, 'checkout', '-q', 'main'); await writeFile(path.join(rebasing, 'a.txt'), 'main\n'); git(rebasing, 'commit', '-q', '-am', 'main')
  git(rebasing, 'checkout', '-q', 'otra')
  try { git(rebasing, 'rebase', 'main') } catch { /* Conflict expected. */ }
  assert.equal((await service.status(scopeFor(rebasing)) as { status: { operation: string } }).status.operation, 'rebase')
  const picking = await repo('cherry')
  git(picking, 'checkout', '-q', '-b', 'otra'); await writeFile(path.join(picking, 'a.txt'), 'otra\n'); git(picking, 'commit', '-q', '-am', 'otra')
  git(picking, 'checkout', '-q', 'main'); await writeFile(path.join(picking, 'a.txt'), 'main\n'); git(picking, 'commit', '-q', '-am', 'main')
  try { git(picking, 'cherry-pick', 'otra') } catch { /* Conflict expected. */ }
  assert.equal((await service.status(scopeFor(picking)) as { status: { operation: string } }).status.operation, 'cherry-pick')

  // E4.3.4: branch changes from the selector need confirmed branchState and nothing running on the same working tree.
  const branchState = (await service.status(scopeFor(main)) as { status: GitStatus }).status
  assert(canChangeBranch(branchState, false, false))
  // E4.4.5: the selector hides the branches of other sessions' worktrees and keeps the session's own; real branches and remotes are untouched.
  const listed = [{ name: 'main' }, { name: 'desarrollo' }, { name: 'cas/wt-aaaaaaaaaa' }, { name: 'cas/wt-bbbbbbbbbb' }, { name: 'cas/otra' }, { name: 'origin/main', remote: true }]
  assert.deepEqual(selectableBranches(listed).map(item => item.name), ['main', 'desarrollo', 'cas/otra'])
  assert.deepEqual(selectableBranches(listed, 'cas/wt-bbbbbbbbbb').map(item => item.name), ['main', 'desarrollo', 'cas/wt-bbbbbbbbbb', 'cas/otra'])
  assert(!canChangeBranch(branchState, true, false) && !canChangeBranch(branchState, false, true) && !canChangeBranch(undefined, false, false))
  assert(!canChangeBranch({ ...branchState, operation: 'merge' }, false, false) && !canChangeBranch({ ...branchState, operation: 'rebase' }, false, false))
  assert(!canChangeBranch(conflicted.status, false, false) && !canChangeBranch({ ...branchState, head: { ...branchState.head, unborn: true } }, false, false))
  const envs = [{ id: 'e1', folderIds: { 'C:/a': 'f1', 'C:/b': 'f2' } }] as unknown as WorkspaceRecord[]
  const conv = (id: string, extra: Partial<Conv>) => ({ id, ...extra }) as Conv
  const mine = conv('a', { folderId: 'f1' }), same = conv('b', { workspaceId: 'e1' }), other = conv('c', { folderIds: ['f9'] })
  assert.deepEqual(sessionFolderIds(same, envs), ['f1', 'f2'])
  assert(otherSessionRunning(mine, [mine, same, other], ['b'], envs))
  assert(!otherSessionRunning(mine, [mine, same, other], ['c'], envs) && !otherSessionRunning(mine, [mine, same, other], ['a'], envs) && !otherSessionRunning(mine, [mine, same, other], [], envs))
  assert.equal(branchChangeRequest('desarrollo'), 'Cambia a la rama `desarrollo`.')

  // Detached HEAD, unborn repository, upstream tracking.
  git(main, 'checkout', '-q', '--detach', 'HEAD~1')
  const detached = await service.status(scopeFor(main)); ok(detached)
  assert.equal(detached.status.head.detached, true); assert.equal(detached.status.head.branch, null); assert.match(detached.status.head.commit ?? '', /^[0-9a-f]{40}$/)
  git(main, 'checkout', '-q', 'main')
  const unborn = await repo('unborn', false)
  const empty = await service.status(scopeFor(unborn)); ok(empty)
  assert.deepEqual(empty.status.head, { branch: 'main', detached: false, commit: null, unborn: true })
  const emptyLog = await service.log(scopeFor(unborn)); ok(emptyLog); assert.deepEqual(emptyLog.commits, [])
  const remote = path.join(base, 'remote.git'); await mkdir(remote); git(remote, 'init', '-q', '--bare')
  const tracking = await repo('tracking'); git(tracking, 'remote', 'add', 'origin', remote); git(tracking, 'push', '-q', '-u', 'origin', 'main')
  await writeFile(path.join(tracking, 'a.txt'), 'dos\n'); git(tracking, 'commit', '-q', '-am', 'local')
  const ahead = await service.status(scopeFor(tracking)); ok(ahead)
  assert.equal(ahead.status.upstream, 'origin/main'); assert.equal(ahead.status.ahead, 1); assert.equal(ahead.status.behind, 0)
  const withRemote = await service.branches(scopeFor(tracking)); ok(withRemote)
  assert(withRemote.branches.some(item => item.name === 'origin/main' && item.remote) && withRemote.branches.some(item => item.name === 'main' && item.upstream === 'origin/main'))

  // A subfolder only sees its own changes and history.
  const nested = await repo('nested')
  await mkdir(path.join(nested, 'sub')); await writeFile(path.join(nested, 'sub', 's.txt'), 's\n'); git(nested, 'add', '.'); git(nested, 'commit', '-q', '-m', 'Solo sub')
  await writeFile(path.join(nested, 'a.txt'), 'fuera\n'); await writeFile(path.join(nested, 'sub', 's.txt'), 'dentro\n')
  const sub = scopeFor(path.join(nested, 'sub'))
  const subDetected = await service.detect(sub); ok(subDetected); assert.deepEqual(subDetected.repository, { atRoot: false, prefix: 'sub' })
  const subStatus = await service.status(sub); ok(subStatus); assert.deepEqual(subStatus.status.changes.map(change => change.path), ['s.txt'])
  const subLog = await service.log(sub); ok(subLog); assert.deepEqual(subLog.commits.map(commit => commit.subject), ['Solo sub'])
  const subDiff = await service.diff(sub); ok(subDiff); assert(subDiff.patch.includes('dentro') && !subDiff.patch.includes('fuera'))

  assert.deepEqual(subDiff.files.map(file => file.path), ['s.txt']); assert(subDiff.patch.includes('--- a/s.txt'))
  assert.deepEqual(subStatus.status.changes.map(change => change.path), ['s.txt'])
  await rename(path.join(nested, 'a.txt'), path.join(nested, 'sub', 'movido.txt')); git(nested, 'add', '-A')
  const moved = await service.status(sub); ok(moved)
  // The pathspec hides the deletion outside the folder, so the move appears as an addition.
  assert(moved.status.changes.some(change => change.path === 'movido.txt' && change.kind === 'added'), JSON.stringify(moved.status.changes))

  const headDiff = await service.diff(scopeFor(dirty), { mode: 'head' }); ok(headDiff)
  assert(headDiff.files.some(file => file.path === 'a.txt') && headDiff.files.some(file => file.path === 'staged.txt') && headDiff.untracked.includes('sin seguimiento.txt'))
  const unbornFile = path.join(unborn, 'primero.txt'); await writeFile(unbornFile, 'x\n'); git(unborn, 'add', 'primero.txt')
  const unbornDiff = await service.diff(scopeFor(unborn), { mode: 'head' }); ok(unbornDiff); assert.deepEqual(unbornDiff.files.map(file => file.path), ['primero.txt'])
  const located = await service.locate(scopeFor(nested)); ok(located); assert.equal(located.gitDir, path.join(nested, '.git'))
  assert.deepEqual((await service.diff(scopeFor(dirty), { mode: 'staged' }) as { untracked: string[] }).untracked, [])
  // New files count their lines (as Git reports a new file); binary files are not counted; CRLF counts the same as LF.
  const counting = await repo('conteo'); await writeFile(path.join(counting, 'nuevo.txt'), 'a\r\nb\r\nc'); await writeFile(path.join(counting, 'lf.txt'), 'x\ny\n'); await writeFile(path.join(counting, 'bin.dat'), Buffer.from([1, 0, 2]))
  const counted = await service.diff(scopeFor(counting), { mode: 'head' }); ok(counted)
  assert.equal(counted.untrackedAdded, 5); assert.equal(counted.untrackedUncounted, 1); assert.equal(counted.untracked.length, 3)
  // The user's system Git configuration (for example core.autocrlf=true on Windows) must apply: a CRLF working copy of an LF file is not a full rewrite.
  const eol = await repo('eol'); await writeFile(path.join(eol, 'e.txt'), 'uno\ndos\ntres\n'); git(eol, 'add', '.'); git(eol, 'commit', '-q', '-m', 'lf')
  await writeFile(path.join(eol, 'e.txt'), 'uno\r\ndos\r\ntres\r\nmas\r\n')
  const configured = (() => { try { return execFileSync('git', ['config', '--get', 'core.autocrlf'], { cwd: eol, encoding: 'utf8' }).trim() } catch { return '' } })()
  const eolDiff = await service.diff(scopeFor(eol), { mode: 'head' }); ok(eolDiff)
  const e = eolDiff.files.find(file => file.path === 'e.txt')
  if (configured === 'true' || configured === 'input') { assert.deepEqual([e?.added, e?.removed], [1, 0], 'autocrlf del sistema no aplicado: ' + JSON.stringify(e)) }
  else assert.deepEqual([e?.added, e?.removed], [4, 3])


  // Diffs: unstaged, staged, per path, binary, rename, limits and path validation.
  const patch = await service.diff(scopeFor(dirty)); ok(patch)
  assert(patch.patch.includes('+modificado') && !patch.patch.includes('+nuevo'))
  assert.deepEqual(patch.files.find(file => file.path === 'a.txt'), { path: 'a.txt', added: 1, removed: 0, binary: false })
  const stagedPatch = await service.diff(scopeFor(dirty), { mode: 'staged' }); ok(stagedPatch)
  assert(stagedPatch.patch.includes('+nuevo') && stagedPatch.files.some(file => file.path === 'nuevo ñandú.txt'))
  const one = await service.diff(scopeFor(dirty), { path: 'a.txt' }); ok(one); assert.deepEqual(one.files.map(file => file.path), ['a.txt'])
  for (const bad of ['', '../x', 'a/../../x', '-p', ':(top)a.txt', 'C:\\Windows\\win.ini', '/etc/passwd', 'a\u0000b', 'x'.repeat(GIT_LIMITS.maxPathLength + 1)]) {
    assert.deepEqual(await service.diff(scopeFor(dirty), { path: bad }), { ok: false, reason: 'failed' }, 'Ruta no válida: ' + JSON.stringify(bad))
  }
  const binary = await repo('binary')
  await writeFile(path.join(binary, 'blob.bin'), Buffer.from([0, 1, 2, 3])); git(binary, 'add', '.'); git(binary, 'commit', '-q', '-m', 'bin')
  await writeFile(path.join(binary, 'blob.bin'), Buffer.from([0, 9, 9, 9, 9]))
  const bin = await service.diff(scopeFor(binary)); ok(bin)
  assert.deepEqual(bin.files, [{ path: 'blob.bin', added: null, removed: null, binary: true }]); assert(/Binary files/.test(bin.patch))
  const large = await repo('large')
  await writeFile(path.join(large, 'big.txt'), Array.from({ length: 40000 }, (_, i) => 'linea ' + i).join('\n') + '\n')
  const bigPatch = await service.diff(scopeFor(large)); ok(bigPatch)
  assert.equal(bigPatch.truncated, false) // Untracked files are not part of git diff.
  git(large, 'add', 'big.txt'); const bigStaged = await service.diff(scopeFor(large), { mode: 'staged' }); ok(bigStaged)
  assert.equal(bigStaged.truncated, true); assert(Buffer.byteLength(bigStaged.patch) <= GIT_LIMITS.maxDiffBytes)

  // Known secrets never leave Main in output.
  process.env.CAS_TEST_API_TOKEN = 'valor-secreto-de-prueba-123456'
  await writeFile(path.join(dirty, 'a.txt'), 'uno\nclave valor-secreto-de-prueba-123456\n')
  const secret = await service.diff(scopeFor(dirty)); ok(secret)
  assert(!secret.patch.includes('valor-secreto-de-prueba-123456') && secret.patch.includes('[REDACTADO]'))
  delete process.env.CAS_TEST_API_TOKEN

  // A hostile repository cannot make read operations run programs.
  const hostile = await repo('hostile')
  const marker = path.join(base, 'ejecutado.txt')
  const mark = path.join(base, 'mark.mjs').replace(/\\/g, '/')
  await writeFile(mark, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(' ') + '\\n')\n`)
  const command = `node ${mark}`
  git(hostile, 'config', 'core.fsmonitor', command + ' fsmonitor')
  git(hostile, 'config', 'core.pager', command + ' pager')
  git(hostile, 'config', 'diff.external', command + ' external')
  git(hostile, 'config', 'diff.evil.textconv', command + ' textconv')
  git(hostile, 'config', 'core.hooksPath', path.join(base, 'hooks-que-no-existen'))
  await writeFile(path.join(hostile, '.gitattributes'), '*.txt diff=evil\n'); git(hostile, 'add', '.'); git(hostile, '-c', 'core.fsmonitor=false', 'commit', '-q', '-m', 'atributos')
  await rm(marker, { force: true }) // The test's own setup commands ran the helpers; only the service is under test below.
  await writeFile(path.join(hostile, 'a.txt'), 'cambio\n'); await writeFile(path.join(hostile, 'nuevo.txt'), 'n\n')
  for (const result of [await service.detect(scopeFor(hostile)), await service.status(scopeFor(hostile)), await service.log(scopeFor(hostile)), await service.branches(scopeFor(hostile)),
    await service.diff(scopeFor(hostile)), await service.diff(scopeFor(hostile), { mode: 'staged', path: 'a.txt' })]) ok(result)
  assert(!await exists(marker), 'Un programa del repositorio se ejecutó: ' + (await exists(marker) ? await readFile(marker, 'utf8') : ''))
  assert(!await exists(path.join(hostile, '.git', 'index.lock')))

  // Authorization: revoked folders and CAS private data are rejected on every call; aborts and shutdown are safe.
  revoked.add(main)
  for (const result of [await service.detect(scopeFor(main)), await service.status(scopeFor(main)), await service.log(scopeFor(main)), await service.branches(scopeFor(main)), await service.diff(scopeFor(main))]) {
    assert.deepEqual(result, { ok: false, reason: 'failed' })
  }
  revoked.delete(main)
  ok(await service.status(scopeFor(main)))
  git(privateProfile, 'init', '-q', '-b', 'main')
  assert.deepEqual(await service.status(scopeFor(privateProfile)), { ok: false, reason: 'failed' })
  const controller = new AbortController(); controller.abort()
  assert.deepEqual(await service.status(scopeFor(main), controller.signal), { ok: false, reason: 'aborted' })
  // E4.3.6: Git always starts from an absolute path resolved from the Main process PATH. A git executable planted in the repository never runs,
  // with or without Windows' own protection (NoDefaultCurrentDirectoryInExePath). This does not defend a PATH already compromised at system level.
  const win = process.platform === 'win32'
  const name = win ? 'git.exe' : 'git'
  const plant = async (dir: string) => {
    if (win) await copyFile(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe'), path.join(dir, name))
    else { await writeFile(path.join(dir, name), '#!/bin/sh\ntouch ejecutado.txt\n'); await chmod(path.join(dir, name), 0o755) }
  }
  const realGit = resolveGitExecutable()
  assert(realGit && path.isAbsolute(realGit) && path.basename(realGit).toLowerCase() === name, 'Debe resolverse el Git instalado: ' + realGit)
  const plantado = await repo('git-plantado'); await plant(plantado)
  const savedPath = process.env.PATH, savedGuard = process.env.NoDefaultCurrentDirectoryInExePath
  try {
    delete process.env.NoDefaultCurrentDirectoryInExePath
    const viaPlanted = await gitService(protection).status(scopeFor(plantado)); ok(viaPlanted)
    assert.equal(viaPlanted.status.head.branch, 'main')
    assert(!await exists(path.join(plantado, 'ejecutado.txt')))
    // Empty and relative PATH entries (and the repository itself as a relative entry) cannot bring in the planted executable.
    process.env.PATH = ['', '.', '..', 'relativa', plantado.slice(plantado.indexOf(path.sep) + 1), '"."', savedPath].join(path.delimiter)
    assert.equal(resolveGitExecutable(), realGit)
    const viaRelative = await gitService(protection).status(scopeFor(plantado)); ok(viaRelative); assert.equal(viaRelative.status.head.branch, 'main')
    assert(!await exists(path.join(plantado, 'ejecutado.txt')))
    // An absolute PATH entry that is the inspected folder resolves, but is refused when it is the folder being inspected.
    process.env.PATH = plantado + path.delimiter + (savedPath ?? '')
    assert.deepEqual(await gitService(protection).status(scopeFor(plantado)), { ok: false, reason: 'git-unavailable' })
    assert(!await exists(path.join(plantado, 'ejecutado.txt')))
    // Git not installed or not resolvable: unavailable, and there is no fallback to a bare `git`.
    process.env.PATH = ''
    assert.equal(resolveGitExecutable(), undefined)
    assert.deepEqual(await gitService(protection).status(scopeFor(plantado)), { ok: false, reason: 'git-unavailable' })
    delete process.env.PATH
    assert.equal(resolveGitExecutable(), undefined)
    assert.deepEqual(await gitService(protection).status(scopeFor(plantado)), { ok: false, reason: 'git-unavailable' })
    assert.deepEqual(await gitService(protection, { executable: path.join(plantado, name) }).status(scopeFor(plantado)), { ok: false, reason: 'git-unavailable' })
    assert(!await exists(path.join(plantado, 'ejecutado.txt')))
  } finally {
    if (savedPath === undefined) delete process.env.PATH; else process.env.PATH = savedPath
    if (savedGuard !== undefined) process.env.NoDefaultCurrentDirectoryInExePath = savedGuard
  }
  // Resolver rules with injected environments (Windows spelling): quotes, relative entries, the working directory and shell scripts.
  if (win) {
    const bin = path.join(base, 'bin-git'), shellOnly = path.join(base, 'bin-cmd'), work = path.join(base, 'bin-trabajo')
    for (const dir of [bin, shellOnly, work]) await mkdir(dir)
    await writeFile(path.join(bin, 'git.exe'), ''); await writeFile(path.join(work, 'git.exe'), ''); await writeFile(path.join(shellOnly, 'git.cmd'), '@echo off')
    assert.equal(resolveGitExecutable({ Path: `"${bin}"` }, 'win32', 'C:\\Otro\\trabajo'), path.join(bin, 'git.exe'))
    assert.equal(resolveGitExecutable({ PATH: [work, bin].join(';') }, 'win32', work), path.join(bin, 'git.exe'), 'Se ignora el directorio de trabajo')
    assert.equal(resolveGitExecutable({ PATH: [';', '.', 'bin-git', shellOnly, ''].join(';') }, 'win32', 'C:\\Otro\\trabajo'), undefined, 'Solo git.exe absoluto')
    assert.equal(resolveGitExecutable({ PATH: '' }, 'win32', 'C:\\Otro\\trabajo'), undefined); assert.equal(resolveGitExecutable({}, 'win32', 'C:\\Otro\\trabajo'), undefined)
  }
  const closing = gitService(protection); closing.close()
  assert.deepEqual(await closing.status(scopeFor(main)), { ok: false, reason: 'aborted' })

  console.log('E4.3.1: servicio Git de solo lectura (detección, estado, historial, ramas, diferencias, límites, secretos, repositorio hostil y autorización) OK.')
} finally {
  service.close()
  await rm(base, { recursive: true, force: true })
}
