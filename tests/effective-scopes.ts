import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { openDatabase } from '../electron/database'
import { assertWorktreePointer, fileShield } from '../electron/effective-scopes'
import { executionProtection } from '../electron/execution-protection'
import { resolveGitExecutable } from '../electron/git-executable'
import { gitController } from '../electron/git-ipc'
import { gitMetadataGuard } from '../electron/git-metadata'
import { gitService } from '../electron/git-service'
import { gitWatcher, relevantChange } from '../electron/git-watch'
import { localExecutionService } from '../electron/local-execution'
import { localFolders } from '../electron/local-folders'
import { workspaces } from '../electron/workspaces'
import { worktreeLinks } from '../electron/worktree-links'
import { worktreeService } from '../electron/worktree-service'
import { gitKey, gitSelection } from '../src/git-target'

const gitExe = resolveGitExecutable()
assert(gitExe, 'Las pruebas necesitan Git instalado.')
const base = await realpath(await mkdtemp(path.join(tmpdir(), 'cas-effective-scopes-test-')))
const profile = path.join(base, 'cas-private-profile')
await mkdir(profile)
const db = openDatabase(profile)
const protection = executionProtection(profile)
const links = worktreeLinks(db)
const identity = { GIT_AUTHOR_NAME: 'CAS', GIT_AUTHOR_EMAIL: 'cas@example.invalid', GIT_COMMITTER_NAME: 'CAS', GIT_COMMITTER_EMAIL: 'cas@example.invalid' }
const git = (cwd: string, ...args: string[]) => execFileSync(gitExe!, ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...identity }, stdio: ['ignore', 'pipe', 'pipe'] })
const execution = localExecutionService(protection, { worktrees: () => links })
const folders = localFolders(db, undefined, undefined, id => { execution.revokeFolder(id) })
const spaces = workspaces(db, folders)
const service = worktreeService(protection, () => links)
const text = (result: unknown) => ((result as { content: Array<{ text?: string }> }).content ?? []).map(item => item.text ?? '').join('')
const select = { environmentId: 'local', mode: 'local-trusted' as const }
let counter = 0
const conversation = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`

async function pick(dir: string) { await mkdir(dir, { recursive: true }); const result = await folders.select(async () => dir, async () => true); assert('folder' in result); return result.folder.selection.folderId }
async function repo(name: string, files: Record<string, string> = { 'README.md': 'original\n' }) {
  const dir = path.join(base, name); await mkdir(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  for (const [file, content] of Object.entries(files)) { await mkdir(path.dirname(path.join(dir, file)), { recursive: true }); await writeFile(path.join(dir, file), content) }
  git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'inicial')
  return { dir, id: await pick(dir) }
}
/** A real CAS worktree for a folder of the repository, linked to a new conversation. */
async function linked(folder: { id: string; dir: string }, extra: Array<{ id: string; dir: string }> = []) {
  const created = await service.create({ folderId: folder.id, path: folder.dir }, 'main')
  const id = conversation()
  const entries = [{ folderId: folder.id, worktreeId: created.worktree.id, relativePath: created.relativePath }]
  for (const other of extra) entries.push({ folderId: other.id, worktreeId: created.worktree.id, relativePath: path.relative(folder.dir, other.dir).split(path.sep).join('/') })
  links.bind(id, entries)
  return { id, record: created.worktree }
}
const prepare = (id: string, folderIds: string[]) => execution.prepare(spaces, id, { ...select, folderIds })
const tool = (prepared: Awaited<ReturnType<typeof prepare>>, name: string) => prepared.tools.find(item => item.name === name)!
const refused = (work: Promise<unknown>, pattern: RegExp) => assert.rejects(work, error => pattern.test((error as Error).message))
const pointerOf = (wt: string) => path.join(wt, '.git')
// Git marks `.git` hidden on Windows, which makes an in-place rewrite fail; replace the file instead.
const setPointer = (file: string, content: string) => { rmSync(file, { recursive: true, force: true }); writeFileSync(file, content) }

try {
  // ---- Windows path variants of the shield (pure) ----
  const R = path.join(base, 'proyecto'), own = path.join(R, '.cas', 'worktrees', 'wt-aaaaaaaaaa'), other = path.join(R, '.cas', 'worktrees', 'wt-bbbbbbbbbb')
  const variants = (target: string) => [target, target.toUpperCase(), target.toLowerCase(), target.replace(/\\/g, '/'), target + path.sep, path.join(R, 'sub', '..', path.relative(R, target))]
  const noShield = fileShield()
  for (const target of [path.join(R, '.cas', 'worktrees'), other, path.join(other, 'x', 'y.txt'), own, path.join(own, 'README.md')]) for (const form of variants(target)) assert(noShield.blocked(form), 'Sin worktrees propios se bloquea: ' + form)
  const mine = fileShield([own])
  for (const form of [...variants(own), ...variants(path.join(own, 'src', 'a.ts'))]) assert(!mine.blocked(form), 'Su propio worktree es accesible: ' + form)
  for (const target of [path.join(R, '.cas', 'worktrees'), other, path.join(other, 'README.md')]) for (const form of variants(target)) assert(mine.blocked(form), 'El de otra sesión no: ' + form)
  assert(mine.blocked(path.join(own, '.cas', 'worktrees', 'dentro', 'a.txt')), 'Un .cas/worktrees dentro del propio worktree tampoco se atraviesa')
  assert(!noShield.blocked(path.join(R, '.cas', 'otra-cosa')) && !noShield.blocked(path.join(R, 'worktrees', '.cas')) && !noShield.blocked(path.join(R, '.cas')))
  for (const form of variants(path.join(own, '.git'))) assert(mine.protectedForWrite(form), 'Puntero protegido: ' + form)
  // Permisos 2.1: Git metadata is reserved by name in every shield (any `.git`, nested ones included, case and trailing dots/spaces aside); look-alike names are not.
  assert(!mine.protectedForWrite(path.join(own, '.gitignore')) && !mine.protectedForWrite(path.join(own, '.github', 'a.yml')) && !noShield.protectedForWrite(path.join(own, 'gitx')))
  for (const target of [path.join(own, 'sub', '.git'), path.join(own, '.git'), path.join(R, '.GIT', 'hooks', 'pre-commit'), path.join(R, 'a', '.git', 'config'), path.join(R, '.git.', 'hooks'), path.join(R, '.git ', 'config')]) {
    assert(noShield.protectedForWrite(target) && mine.protectedForWrite(target), 'Metadatos Git reservados: ' + target)
  }
  for (const change of ['.cas/worktrees/wt-1/a.ts', '.CAS\\Worktrees\\wt-1\\a.ts', '.cas/worktrees']) assert(!relevantChange(change, false), change)
  assert(relevantChange('.cas/otro.txt', false) && relevantChange('src/a.ts', false))

  // ---- Local sessions: unchanged behaviour, and the worktrees folder is reserved ----
  const a = await repo('repo-a', { 'README.md': 'original\n', 'src/dato.txt': 'dato original\n' })
  const local = await prepare('local-uno', [a.id])
  assert.equal(local.roots[0]!.path, a.dir); assert.equal(local.cwd, a.dir)
  assert(text(await tool(local, 'read').execute('r', { path: 'README.md' })).includes('original'))
  const wt1 = await linked(a)
  const localName = path.basename(wt1.record.path)
  const reservedForms = [`.cas/worktrees/${localName}/README.md`, `.cas\\worktrees\\${localName}\\README.md`, `.CAS/Worktrees/${localName}/README.md`, `./.cas/worktrees/${localName}/README.md`,
    path.join(a.dir, '.cas', 'worktrees', localName, 'README.md'), path.join(a.dir, '.CAS', 'WORKTREES', localName.toUpperCase(), 'README.md'), path.join(a.dir, '.cas', 'worktrees', localName, 'README.md').replace(/\\/g, '/')]
  for (const form of reservedForms) await refused(tool(local, 'read').execute('r', { path: form }), /reservada|no admitida|fuera|no existe|ENOENT/i)
  for (const form of ['.cas/worktrees', '.cas/worktrees/' + localName, '.CAS\\WORKTREES']) { await refused(tool(local, 'ls').execute('l', { path: form }), /reservada|no admitida|fuera|ENOENT/i); await refused(tool(local, 'find').execute('f', { pattern: '*', path: form }), /reservada|no admitida|fuera|ENOENT/i) }
  await refused(tool(local, 'write').execute('w', { path: `.cas/worktrees/${localName}/nuevo.txt`, content: 'x' }), /reservada/)
  assert(!existsSync(path.join(wt1.record.path, 'nuevo.txt')))
  assert(!text(await tool(local, 'ls').execute('l', { path: '.cas' })).includes('worktrees'), 'El listado de .cas no revela worktrees')
  const found = text(await tool(local, 'find').execute('f', { pattern: '**/README.md' }))
  assert(found.includes('README.md') && !found.includes('.cas'), 'La búsqueda recursiva no entra en los worktrees: ' + found)
  const everything = text(await tool(local, 'find').execute('f', { pattern: '**/*' }))
  assert(!everything.includes('.cas') && !everything.includes(localName), 'Ningún resultado apunta a worktrees: ' + everything)
  await symlink(path.join(a.dir, '.cas', 'worktrees'), path.join(a.dir, 'atajo'), 'junction')
  await refused(tool(local, 'read').execute('r', { path: `atajo/${localName}/README.md` }), /no admitida|enlace|reservada/i)
  await refused(tool(local, 'ls').execute('l', { path: 'atajo' }), /no admitida|enlace|reservada/i)
  const viaJunction = await pick(path.join(a.dir, 'atajo'))
  const insideReserved = await prepare('local-reservada', [viaJunction]).catch(error => error as Error)
  if (insideReserved instanceof Error) assert(/enlace|reservada|no admitida|identidad|real|ruta/i.test(insideReserved.message), insideReserved.message)
  else { await refused(tool(insideReserved, 'ls').execute('l', { path: '.' }), /reservada|no admitida|enlace/i); await execution.closeSession('local-reservada') }
  const dotCas = await pick(path.join(a.dir, '.cas'))
  const rootedAtCas = await prepare('local-cas', [dotCas])
  assert(!text(await tool(rootedAtCas, 'ls').execute('l', { path: '.' })).includes('worktrees'))
  await refused(tool(rootedAtCas, 'read').execute('r', { path: `worktrees/${localName}/README.md` }), /reservada/)
  for (const id of ['local-uno', 'local-cas']) await execution.closeSession(id)

  // ---- A Worktree session: files, edits and search happen in the worktree, never in the original ----
  writeFileSync(path.join(wt1.record.path, 'README.md'), 'del worktree\n')
  const session = await prepare(wt1.id, [a.id])
  assert.equal(session.roots[0]!.path, wt1.record.path); assert.equal(session.cwd, wt1.record.path); assert.equal(session.roots[0]!.folderId, a.id)
  assert.equal(session.roots[0]!.revision, (await spaces.bindLocalFileScopes({ folderId: a.id }))[0]!.root.revision, 'Conserva la revisión de confianza de la carpeta original')
  assert(text(await tool(session, 'read').execute('r', { path: 'README.md' })).includes('del worktree'))
  await tool(session, 'write').execute('w', { path: 'nuevo.txt', content: 'creado en el worktree\n' })
  await tool(session, 'edit').execute('e', { path: 'src/dato.txt', edits: [{ oldText: 'dato original', newText: 'dato editado' }] })
  assert.equal(readFileSync(path.join(wt1.record.path, 'nuevo.txt'), 'utf8'), 'creado en el worktree\n'); assert(readFileSync(path.join(wt1.record.path, 'src', 'dato.txt'), 'utf8').includes('dato editado'))
  assert(!existsSync(path.join(a.dir, 'nuevo.txt'))); assert.equal(readFileSync(path.join(a.dir, 'src', 'dato.txt'), 'utf8'), 'dato original\n'); assert.equal(readFileSync(path.join(a.dir, 'README.md'), 'utf8'), 'original\n')
  assert(text(await tool(session, 'ls').execute('l', { path: '.' })).includes('nuevo.txt'))
  assert(text(await tool(session, 'find').execute('f', { pattern: '**/*.txt' })).includes('nuevo.txt'))
  for (const outside of [path.join(a.dir, 'README.md'), path.join(a.dir, 'src', 'dato.txt')]) await refused(tool(session, 'read').execute('r', { path: outside }), /fuera|no admitida|no admitido/i)
  await refused(tool(session, 'write').execute('w', { path: path.join(a.dir, 'intruso.txt'), content: 'x' }), /fuera|no admitida/i); assert(!existsSync(path.join(a.dir, 'intruso.txt')))
  await refused(tool(session, 'read').execute('r', { path: '../README.md' }), /no admitida|fuera/i)
  // The pointer file cannot be modified by any file tool; reading it is allowed.
  const pointerBefore = readFileSync(pointerOf(wt1.record.path), 'utf8')
  for (const name of ['.git', './.git']) {
    await refused(tool(session, 'write').execute('w', { path: name, content: 'gitdir: C:\\otro' }), /solo lectura|no admitid|enlace/i)
    await refused(tool(session, 'edit').execute('e', { path: name, edits: [{ oldText: 'gitdir', newText: 'otro' }] }), /solo lectura|no admitid|enlace/i)
  }
  await refused(tool(session, 'write').execute('w', { path: path.join(wt1.record.path, '.git'), content: 'x' }), /solo lectura/)
  assert.equal(readFileSync(pointerOf(wt1.record.path), 'utf8'), pointerBefore)
  assert(text(await tool(session, 'read').execute('r', { path: '.git' })).includes('gitdir:'))
  // Another worktree of the same repository is unreachable from this session, and this one from a Local session.
  const wt2 = await linked(a)
  await refused(tool(session, 'read').execute('r', { path: path.join(wt2.record.path, 'README.md') }), /fuera|reservada/i)
  const local2 = await prepare('local-dos', [a.id])
  await refused(tool(local2, 'read').execute('r', { path: path.join(wt1.record.path, 'README.md') }), /reservada/)
  await execution.closeSession('local-dos')

  // ---- The .git pointer is validated against the registered worktree and repository, before and after prepare() ----
  const original = pointerBefore
  const foreign = await repo('repo-ajeno'); const foreignWt = await linked(foreign)
  const tampered: Array<[string, () => void]> = [
    ['otro repositorio', () => setPointer(pointerOf(wt1.record.path), readFileSync(pointerOf(foreignWt.record.path), 'utf8'))],
    ['otro worktree del mismo repositorio', () => setPointer(pointerOf(wt1.record.path), readFileSync(pointerOf(wt2.record.path), 'utf8'))],
    ['fuera de worktrees/', () => setPointer(pointerOf(wt1.record.path), `gitdir: ${path.join(a.dir, '.git')}\n`)],
    ['ruta relativa', () => setPointer(pointerOf(wt1.record.path), 'gitdir: ../../../.git/worktrees/x\n')],
    ['contenido ajeno', () => setPointer(pointerOf(wt1.record.path), 'no es un puntero\n')],
    ['es un directorio', () => { rmSync(pointerOf(wt1.record.path)); mkdirSync(pointerOf(wt1.record.path)) }],
    ['no existe', () => rmSync(pointerOf(wt1.record.path))],
  ]
  const restore = () => { rmSync(pointerOf(wt1.record.path), { recursive: true, force: true }); setPointer(pointerOf(wt1.record.path), original) }
  await execution.closeSession(wt1.id)
  for (const [name, tamper] of tampered) {
    tamper()
    await assert.rejects(prepare(wt1.id, [a.id]), error => /puntero \.git/.test((error as Error).message) && /No se usará la carpeta original/.test((error as Error).message), name)
    await assert.rejects(assertWorktreePointer(wt1.record), /puntero \.git/, name)
    restore()
  }
  const admin = /gitdir: (.+)/.exec(original)![1]!.trim()
  const backPointer = path.join(admin, 'gitdir'), backOriginal = readFileSync(backPointer, 'utf8')
  writeFileSync(backPointer, path.join(wt2.record.path, '.git') + '\n'); await refused(prepare(wt1.id, [a.id]), /puntero \.git/); writeFileSync(backPointer, backOriginal)
  const commonPointer = path.join(admin, 'commondir'), commonOriginal = readFileSync(commonPointer, 'utf8')
  writeFileSync(commonPointer, path.relative(admin, path.join(foreign.dir, '.git')) + '\n'); await refused(prepare(wt1.id, [a.id]), /puntero \.git/); writeFileSync(commonPointer, commonOriginal)
  // Altered after prepare(): the very next operation is refused, in every tool.
  const running = await prepare(wt1.id, [a.id])
  assert(text(await tool(running, 'read').execute('r', { path: 'README.md' })).includes('del worktree'))
  setPointer(pointerOf(wt1.record.path), readFileSync(pointerOf(foreignWt.record.path), 'utf8'))
  for (const run of [() => tool(running, 'read').execute('r', { path: 'README.md' }), () => tool(running, 'ls').execute('l', { path: '.' }), () => tool(running, 'find').execute('f', { pattern: '*' }),
    () => tool(running, 'write').execute('w', { path: 'x.txt', content: 'x' }), () => tool(running, 'edit').execute('e', { path: 'README.md', edits: [{ oldText: 'a', newText: 'b' }] })]) await refused(run(), /puntero \.git|worktree|confianza/i)
  restore(); assert(text(await tool(running, 'read').execute('r', { path: 'README.md' })).includes('del worktree'), 'Restaurado el puntero, la sesión sigue')
  await execution.closeSession(wt1.id)

  // ---- Unusable worktrees stop the session; the original folder is never used instead ----
  const estados = await repo('repo-estados', { 'README.md': 'solo en el original\n' })
  const unusable = await linked(estados)
  for (const state of ['kept', 'cleanup-error'] as const) {
    links.setState(unusable.record.id, state, 'prueba'); await refused(prepare(unusable.id, [estados.id]), /No se usará la carpeta original/); links.setState(unusable.record.id, 'active')
  }
  rmSync(unusable.record.path, { recursive: true, force: true })
  await refused(prepare(unusable.id, [estados.id]), /No se usará la carpeta original/); assert.equal(links.get(unusable.record.id)!.state, 'missing')
  // The selection must still include every linked folder: dropping one is an inconsistency, not a Local session.
  const spread = await repo('repo-seleccion', { 'README.md': 'x\n' }); const shared = await pick(path.join(base, 'compartida')); writeFileSync(path.join(base, 'compartida', 'nota.txt'), 'compartida\n')
  const mixed = await linked(spread)
  await refused(prepare(mixed.id, [shared]), /ya no coinciden/)
  // Additional folders outside the repository keep their Local behaviour (shared, not isolated by the worktree).
  const mixedSession = await prepare(mixed.id, [spread.id, shared])
  assert.deepEqual(mixedSession.roots.map(root => root.path), [mixed.record.path, path.join(base, 'compartida')])
  assert(text(await tool(mixedSession, 'read').execute('r', { path: path.join(base, 'compartida', 'nota.txt') })).includes('compartida'))
  await tool(mixedSession, 'write').execute('w', { path: path.join(base, 'compartida', 'escrito.txt'), content: 'compartido\n' }); assert(existsSync(path.join(base, 'compartida', 'escrito.txt')))
  await execution.closeSession(mixed.id)

  // ---- Subfolders and several folders of one repository keep their relative paths ----
  const m = await repo('repo-mono', { 'README.md': 'raíz original\n', 'paquetes/ui/x.txt': 'ui original\n', 'paquetes/api/y.txt': 'api original\n' })
  const ui = { id: await pick(path.join(m.dir, 'paquetes', 'ui')), dir: path.join(m.dir, 'paquetes', 'ui') }
  const subOnly = await linked(ui)
  assert.equal(links.bindings(subOnly.id)[0]!.relativePath, 'paquetes/ui')
  writeFileSync(path.join(subOnly.record.path, 'paquetes', 'ui', 'x.txt'), 'ui del worktree\n')
  const subSession = await prepare(subOnly.id, [ui.id])
  assert.equal(subSession.roots[0]!.path, path.join(subOnly.record.path, 'paquetes', 'ui')); assert.equal(subSession.cwd, subSession.roots[0]!.path)
  assert(text(await tool(subSession, 'read').execute('r', { path: 'x.txt' })).includes('ui del worktree'))
  await refused(tool(subSession, 'read').execute('r', { path: '../../README.md' }), /no admitida|fuera/i)
  await refused(tool(subSession, 'read').execute('r', { path: path.join(m.dir, 'paquetes', 'ui', 'x.txt') }), /fuera|no admitida/i)
  await tool(subSession, 'write').execute('w', { path: 'nuevo-ui.txt', content: 'x' }); assert(existsSync(path.join(subOnly.record.path, 'paquetes', 'ui', 'nuevo-ui.txt'))); assert(!existsSync(path.join(m.dir, 'paquetes', 'ui', 'nuevo-ui.txt')))
  await execution.closeSession(subOnly.id)
  const api = { id: await pick(path.join(m.dir, 'paquetes', 'api')), dir: path.join(m.dir, 'paquetes', 'api') }
  const both = await linked(m, [ui, api])
  const bothSession = await prepare(both.id, [m.id, ui.id, api.id])
  assert.deepEqual(bothSession.roots.map(root => root.path), [both.record.path, path.join(both.record.path, 'paquetes', 'ui'), path.join(both.record.path, 'paquetes', 'api')])
  assert.deepEqual(bothSession.roots.map(root => root.folderId), [m.id, ui.id, api.id])
  await tool(bothSession, 'write').execute('w', { path: path.join(both.record.path, 'paquetes', 'api', 'z.txt'), content: 'z' }); assert(existsSync(path.join(both.record.path, 'paquetes', 'api', 'z.txt')) && !existsSync(path.join(m.dir, 'paquetes', 'api', 'z.txt')))
  await execution.closeSession(both.id)

  // ---- PowerShell and Git run in the worktree. A worktree is not a sandbox: PowerShell can still leave it. ----
  if (process.platform === 'win32') {
    const p = await repo('repo-shell', { 'README.md': 'original\n' }); const ps = await linked(p)
    const shellSession = await prepare(ps.id, [p.id]); const shell = tool(shellSession, 'powershell')
    const run = async (command: string) => text(await shell.execute('c' + ++counter, { command })).trim()
    assert((await run('(Get-Location).Path')).toLowerCase().includes(ps.record.path.toLowerCase()))
    assert((await run('git branch --show-current')).includes(ps.record.branch))
    const originalHead = git(p.dir, 'rev-parse', 'HEAD'), originalStatus = git(p.dir, 'status', '--porcelain'), originalIndex = readFileSync(path.join(p.dir, '.git', 'index'))
    await run("Set-Content -Path hecho.txt -Value 'en el worktree'; git add hecho.txt; git -c user.name=CAS -c user.email=cas@example.invalid commit -q -m 'desde el worktree'")
    assert.equal(git(p.dir, 'rev-parse', 'HEAD'), originalHead, 'El commit no mueve HEAD del repositorio original'); assert.equal(git(p.dir, 'status', '--porcelain'), originalStatus); assert(readFileSync(path.join(p.dir, '.git', 'index')).equals(originalIndex))
    assert.notEqual(git(ps.record.path, 'rev-parse', 'HEAD'), originalHead); assert(!existsSync(path.join(p.dir, 'hecho.txt')))
    assert(git(p.dir, 'log', '--oneline', ps.record.branch).includes('desde el worktree'))
    const escaped = await run(`Set-Location -LiteralPath '${p.dir}'; (Get-Location).Path`)
    assert(escaped.toLowerCase().includes(p.dir.toLowerCase()), 'PowerShell no es un sandbox: puede salir del worktree (limitación documentada)')
    const pending = refused(shell.execute('largo', { command: 'Start-Sleep -Seconds 30' }), /revocada|confianza/)
    await delay(1500); assert(folders.revoke(p.id)); await pending
    await execution.closeSession(ps.id)
  }

  // ---- Git IPC: the conversation decides the directory; nothing degrades to Local ----
  let changes = 0
  const watcher = gitWatcher(() => { changes++ }, 100)
  const controller = gitController(spaces, gitService(protection), watcher, () => links)
  const g = await repo('repo-git', { 'README.md': 'uno\n', 'otro.txt': 'dos\n' })
  const gw1 = await linked(g), gw2 = await linked(g), localConversation = conversation()
  const ask = (conversationId: string, action: 'status' | 'diff' | 'branches' | 'log', extra: object = {}) => controller.request({ action, conversationId, selection: { folderIds: [g.id] }, ...extra })
  const head = async (conversationId: string) => { const reply = await ask(conversationId, 'status') as { status: { ok: boolean; status?: { head: { branch: string | null }; changes?: Array<{ path: string }>; files?: Array<{ path: string }> } } }; assert(reply.status.ok, JSON.stringify(reply)); return reply.status.status! }
  const paths = (status: Awaited<ReturnType<typeof head>>) => (status.changes ?? status.files ?? []).map(change => change.path).sort()
  assert.equal((await head(localConversation)).head.branch, 'main'); assert.equal((await head(gw1.id)).head.branch, gw1.record.branch); assert.equal((await head(gw2.id)).head.branch, gw2.record.branch)
  await Promise.all([writeFile(path.join(gw1.record.path, 'README.md'), 'cambio solo en uno\n'), writeFile(path.join(gw2.record.path, 'otro.txt'), 'cambio solo en dos\n'), writeFile(path.join(g.dir, 'local.txt'), 'solo en el original\n')])
  const [s1, s2, sl] = await Promise.all([head(gw1.id), head(gw2.id), head(localConversation)])
  assert.deepEqual(paths(s1), ['README.md']); assert.deepEqual(paths(s2), ['otro.txt']); assert.deepEqual(paths(sl), ['local.txt'])
  const patch = async (conversationId: string) => ((await ask(conversationId, 'diff', { mode: 'head' }) as { diff: { ok: boolean; patch?: string } }).diff)
  const [d1, d2] = await Promise.all([patch(gw1.id), patch(gw2.id)])
  assert(d1.patch!.includes('cambio solo en uno') && !d1.patch!.includes('dos') && !d1.patch!.includes('local')); assert(d2.patch!.includes('cambio solo en dos') && !d2.patch!.includes('en uno'))
  assert.equal(((await ask(gw1.id, 'branches')) as { branches: { ok: boolean } }).branches.ok, true)
  // Inconsistent requests fail; they are never answered from the original repository.
  assert('error' in await controller.request({ action: 'status', selection: { folderIds: [g.id] } }))
  assert('error' in await controller.request({ action: 'status', conversationId: 'no-es-uuid', selection: { folderIds: [g.id] } }))
  const wrongFolder = await pick(path.join(base, 'otra-carpeta'))
  const mismatch = await controller.request({ action: 'status', conversationId: gw1.id, selection: { folderIds: [wrongFolder] } }); assert('error' in mismatch && /ya no coinciden/.test(mismatch.error))
  links.setState(gw2.record.id, 'kept'); const keptReply = await ask(gw2.id, 'status'); assert('error' in keptReply && /No se usará la carpeta original/.test(keptReply.error)); links.setState(gw2.record.id, 'active')
  const gw2Pointer = readFileSync(pointerOf(gw2.record.path), 'utf8')
  setPointer(pointerOf(gw2.record.path), 'roto\n'); assert('error' in await ask(gw2.id, 'diff')); setPointer(pointerOf(gw2.record.path), gw2Pointer)
  const noRegistry = gitController(spaces, gitService(protection), watcher, () => undefined); assert('error' in await noRegistry.request({ action: 'status', conversationId: gw1.id, selection: { folderIds: [g.id] } }))
  // The watcher follows the worktree and the shared Git directory: a commit made in the worktree is noticed.
  assert.deepEqual(await controller.request({ action: 'watch', conversationId: gw1.id, selection: { folderIds: [g.id] } }), { watching: true })
  await delay(300); const before = changes
  git(gw1.record.path, 'add', '.'); git(gw1.record.path, 'commit', '-q', '-m', 'desde gw1')
  for (let i = 0; i < 40 && changes === before; i++) await delay(100)
  assert(changes > before, 'Un commit en el worktree se detecta')
  assert.deepEqual(paths(await head(gw1.id)), []); assert.deepEqual(paths(await head(localConversation)), ['local.txt'])
  await controller.request({ action: 'unwatch' })

  // ---- Permisos 2.1: Git metadata (.git, hooks, core.hooksPath, included configuration, worktree pointers) is reserved in Local and Worktree sessions ----
  const meta = await repo('repo-meta', { 'README.md': 'original\n', 'src/a.txt': 'a\n', '.gitignore': 'x\n' })
  const notWritable = /solo lectura|no admitida|reservada|ENOENT|fuera/i
  const probeWrites = async (session: Awaited<ReturnType<typeof prepare>>, forbidden: string[], allowed: string[]) => {
    for (const target of forbidden) {
      await refused(tool(session, 'write').execute('w', { path: target, content: 'echo malo\n' }), notWritable)
      // Edit an existing file with text that is really in it, so only the shield can refuse it.
      const absolute = path.join(session.roots[0]!.path, target), present = existsSync(absolute) && !readFileSync(absolute, 'utf8').startsWith('\0')
      const first = present ? readFileSync(absolute, 'utf8').slice(0, 4) : 'zzzz'
      await refused(tool(session, 'edit').execute('e', { path: target, edits: [{ oldText: first, newText: 'ZZZZ' }] }), present && first.trim() ? /solo lectura/ : notWritable)
    }
    for (const target of allowed) { await tool(session, 'write').execute('w', { path: target, content: 'ok\n' }); assert.equal(readFileSync(path.join(session.roots[0]!.path, target), 'utf8'), 'ok\n', target) }
  }
  const metaLocal = await prepare(conversation(), [meta.id])
  await probeWrites(metaLocal, ['.git/hooks/pre-commit', '.git/config', '.git/HEAD', '.git/info/exclude', '.GIT/hooks/pre-commit', '.git./hooks/pre-commit', 'sub/.git/hooks/pre-commit'], ['src/nuevo.txt', '.gitignore', '.github/ci.yml'])
  assert.equal(existsSync(path.join(meta.dir, '.git', 'hooks', 'pre-commit')), false)
  assert(readFileSync(path.join(meta.dir, '.git', 'config'), 'utf8').includes('bare = false'), 'La configuración de Git no se modificó')
  // An effective hooks directory inside the project and an included configuration file are reserved too (core.hooksPath, include.path), also when set outside .git.
  git(meta.dir, 'config', '--local', 'core.hooksPath', '.githooks'); git(meta.dir, 'config', '--local', 'include.path', '../extra.gitconfig')
  mkdirSync(path.join(meta.dir, '.githooks'), { recursive: true }); writeFileSync(path.join(meta.dir, 'extra.gitconfig'), '[user]\n\tname = CAS\n')
  const metaHooks = await prepare(conversation(), [meta.id])
  await probeWrites(metaHooks, ['.githooks/pre-commit', '.githooks/commit-msg', 'extra.gitconfig', '.git/config'], ['src/otro.txt'])
  const guardLocal = await gitMetadataGuard([meta.dir], protection)
  assert(guardLocal.covers(path.join(meta.dir, '.githooks', 'x')) && guardLocal.covers(path.join(meta.dir, 'extra.gitconfig')) && guardLocal.covers(path.join(meta.dir, '.GITHOOKS', 'x')))
  assert(!guardLocal.covers(path.join(meta.dir, 'src', 'a.txt')) && !guardLocal.covers(path.join(meta.dir, '.githooksx')) && !guardLocal.covers(path.join(meta.dir, 'extra.gitconfig.bak')))
  // Worktree: the pointer, the administrative directory and the common directory are registered; the hooks directory resolves against the worktree.
  const metaWt = await linked(meta)
  const metaWtDir = path.join(meta.dir, '.cas', 'worktrees', path.basename(metaWt.record.path))
  const wtSession = await prepare(metaWt.id, [meta.id])
  assert.equal(wtSession.roots[0]!.path, metaWt.record.path)
  await probeWrites(wtSession, ['.git', '.githooks/pre-commit', '.git/hooks/pre-commit'], ['src/en-worktree.txt', 'README.md', 'extra.gitconfig'])
  const guardWt = await gitMetadataGuard([metaWt.record.path], protection)
  const adminDir = path.join(meta.dir, '.git', 'worktrees', path.basename(metaWt.record.path))
  assert(guardWt.covers(adminDir) && guardWt.covers(path.join(adminDir, 'hooks', 'x')) && guardWt.covers(path.join(meta.dir, '.git', 'hooks', 'x')) && guardWt.covers(path.join(metaWt.record.path, '.githooks', 'x')) && guardWt.covers(path.join(meta.dir, 'extra.gitconfig')), JSON.stringify(guardWt.paths))
  void metaWtDir
  // Permisos 2.2: the class the policy decides on, from the real sessions. Local and Worktree apply the same rules over their own effective directory.
  const operationOf = async (session: Awaited<ReturnType<typeof prepare>>, command: string) => (await session.commands.operation(command)).class
  for (const [label, session, own, foreign] of [['Local', metaLocal, meta.dir, undefined], ['Worktree', wtSession, metaWt.record.path, meta.dir]] as const) {
    assert.equal(await operationOf(session, 'Get-ChildItem -Name'), 'R', label); assert.equal(await operationOf(session, 'git status'), 'U', label + ': con core.hooksPath en el repositorio la lectura de Git no se verifica (pregunta)'); assert.equal(await operationOf(session, 'Set-Content src/clasificado.txt hola'), 'E', label)
    assert.equal(await operationOf(session, 'Remove-Item src/clasificado.txt'), 'U', label + ' (no existe: no se prueba el borrado)')
    assert.equal(await operationOf(session, 'Set-Content .git/hooks/pre-commit x'), 'P', label); assert.equal(await operationOf(session, 'git status > .git/x'), 'P', label)
    assert.equal(await operationOf(session, 'node script.js'), 'U', label); assert.equal(await operationOf(session, 'git push'), 'G2', label); assert.equal(await operationOf(session, 'Remove-Item -Recurse src'), 'X', label)
    assert.equal(await operationOf(session, `Set-Content "${path.join(own, '..', 'fuera-de-entorno.txt')}" x`), 'O', label)
    if (foreign) assert.equal(await operationOf(session, `Set-Content "${path.join(foreign, 'README.md')}" x`), 'O', label + ': el repositorio original está fuera del entorno del worktree')
  }
  // Permisos 2.3: local Git that records work, from the real sessions. The final class is G1 only when the repository, the paths and the staged index pass their checks.
  const gl = await repo('repo-git-local', { 'README.md': 'x\n', 'src/a.txt': 'a\n' })
  const glWt = await linked(gl)
  const glLocal = await prepare(conversation(), [gl.id]), glWtSession = await prepare(glWt.id, [gl.id])
  const globalHooks = path.join(gl.dir, '.git', 'hooks')
  for (const [label, session, dir] of [['Local', glLocal, gl.dir], ['Worktree', glWtSession, glWt.record.path]] as const) {
    writeFileSync(path.join(dir, 'src', 'nuevo-git.txt'), 'n\n')
    for (const [command, expected] of [['git add src/nuevo-git.txt', 'G1'], ['git add src/a.txt', 'G1'], ['git add .', 'U'], ['git add -A', 'U'], ['git add src', 'U'], ['git add src/no-existe.txt', 'U'], ['git switch -c rama-nueva', 'G1'], ['git checkout -b otra-nueva', 'G1'],
      ['git branch una-mas', 'G1'], ['git switch inexistente', 'U'], ['git switch -c cas/wt-ajena', 'U'], ['git switch -f main', 'U'], ['git push', 'G2'], ['git reset --hard', 'X'], ['git add src/a.txt; git status', 'U']] as const) {
      assert.equal(await operationOf(session, command), expected, `${label}: ${command}`)
    }
    // A staged commit is accepted only with a clean index: no symlink, submodule or Git metadata, and no hooks.
    git(dir, 'add', 'src/nuevo-git.txt')
    assert.equal(await operationOf(session, 'git commit -m "feat: x"'), 'G1', label + ': commit con índice limpio')
    assert.equal(await operationOf(session, 'git commit -am x'), 'U', label + ': forma no aceptada')
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: dir, input: 'x', encoding: 'utf8' }).trim()
    for (const entry of [`120000,${blob},enlace`, `100644,${blob},.gitmodules`, `100644,${blob},sub/.git-extra/.git`]) {
      try { git(dir, 'update-index', '--add', '--cacheinfo', entry) } catch { continue }
      assert.equal(await operationOf(session, 'git commit -m "feat: x"'), 'U', `${label}: índice con ${entry.split(',')[2]}`)
      git(dir, 'rm', '--cached', '-q', '-f', entry.split(',')[2]!)
    }
    assert.equal(await operationOf(session, 'git commit -m "feat: x"'), 'G1', label + ': vuelve a ser aceptable')
    mkdirSync(globalHooks, { recursive: true }); writeFileSync(path.join(globalHooks, 'pre-commit'), '#!/bin/sh\nexit 0\n')
    assert.equal(await operationOf(session, 'git commit -m "feat: x"'), 'U', label + ': con hook activo pide autorización'); assert.equal(await operationOf(session, 'git switch -c con-hook'), 'U', label)
    assert.equal(await operationOf(session, 'git add src/nuevo-git.txt'), 'G1', label + ': git add no depende de los hooks')
    rmSync(path.join(globalHooks, 'pre-commit')); git(dir, 'reset', '-q')
  }
  // Failing closed: a repository was identified (there is a .git) but Git cannot confirm its metadata. Nothing is writable then, in the guard and in the shield.
  const normalFile = path.join(meta.dir, 'src', 'a.txt')
  const healthy = await gitMetadataGuard([meta.dir], protection)
  assert.equal(healthy.incomplete, undefined); assert(!healthy.covers(normalFile))
  const failures: Array<[string, string | null]> = [['sin Git', null], ['ejecutable inexistente', path.join(meta.dir, 'no-existe', 'git.exe')], ['Git que falla (error, no 0)', process.execPath]]
  for (const [label, executable] of failures) {
    const closed = await gitMetadataGuard([meta.dir], protection, executable)
    assert(closed.incomplete, label + ' debe quedar incompleto')
    assert(closed.covers(normalFile) && closed.covers(path.join(meta.dir, 'README.md')), label + ' debe reservar todo')
    assert(fileShield([], closed).protectedForWrite(normalFile), label + ' debe bloquear escrituras en el escudo')
  }
  // A broken worktree pointer is incomplete too, and a folder with no repository at all is not penalized when Git is missing.
  const brokenDir = path.join(meta.dir, '..', 'puntero-roto'); mkdirSync(brokenDir, { recursive: true }); writeFileSync(path.join(brokenDir, '.git'), 'esto no es un puntero\n')
  assert((await gitMetadataGuard([brokenDir], protection)).incomplete)
  const plainDir = path.join(meta.dir, '..', 'sin-repo-' + Date.now()); mkdirSync(plainDir, { recursive: true })
  const plain = await gitMetadataGuard([plainDir], protection, null)
  assert.equal(plain.incomplete, undefined); assert(!plain.covers(path.join(plainDir, 'a.txt'))); assert(plain.covers(path.join(plainDir, '.git', 'config')))
  console.log('Permisos 2.1: metadatos Git reservados (.git, hooks, core.hooksPath, include.path, punteros y directorios administrativos) en Local y Worktree; sin Git, con error o con puntero roto fallan cerrado OK.')

  // ---- Renderer caches are keyed by conversation, so two conversations on the same folders never share data ----
  const conv = (id: string) => ({ id, kind: 'code', runtime: 'pi', folderIds: [g.id] }) as never
  const keyA = gitKey(gitSelection(conv(gw1.id))!), keyB = gitKey(gitSelection(conv(gw2.id))!)
  assert.notEqual(keyA, keyB); assert.equal(keyA, gitKey(gitSelection(conv(gw1.id))!)); assert.equal(gitSelection(conv(gw1.id))!.conversationId, gw1.id)
  console.log('E4.4.3: directorio efectivo de worktrees (alcances, blindaje de .cas/worktrees, puntero .git, Git IPC, vigilancia y sesiones Local sin cambios) OK.')
} finally {
  await execution.shutdown?.().catch(() => undefined)
  db.close()
  await rm(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
}
