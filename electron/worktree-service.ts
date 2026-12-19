import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, realpath, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { resolveGitExecutable } from './git-executable'
import { toolEnvironment, type ExecutionProtection } from './execution-protection'
import { acquireRepositoryLock, RepositoryBusyError } from './worktree-lock'
import type { WorktreeLinks, WorktreeRecord } from './worktree-links'

/**
 * E4.4.2: the worktree service of Main. It creates, lists, removes and reconciles the worktrees CAS manages and nothing else.
 *
 * Pi has no worktree support, so Git is the mechanism; the registry of E4.4.1 (`worktree-links`) is the source of truth for what CAS owns.
 * Rules that hold for every operation:
 *  - Only worktrees registered by CAS (under `<project>/.cas/worktrees/`, branch `cas/wt-…`) are ever changed. Worktrees and branches made by
 *    Claude Desktop, other tools or the user are only listed, never touched, and the global `git worktree prune` is never used.
 *  - Creation is all or nothing. The intent is registered first; whatever the attempt created is undone in reverse order if a step fails, and
 *    only what that attempt created. A rollback that cannot finish leaves the record in `cleanup-error` with the diagnostic.
 *  - Operations on one repository are serialized in this process and, through a lock file in the shared Git directory, across processes.
 *  - Nothing destructive happens on its own: removing a worktree with changes needs an explicit flag, branches are deleted only on request
 *    and only when integrated, and inconsistent states are reported, not repaired by deleting.
 *  - Repository hooks do not run during CAS's own Git writes, and Git is started by its absolute path.
 * Using a worktree as the working directory of a session is not part of this stage.
 */

export type WorktreeErrorCode = 'git-unavailable' | 'not-a-repository' | 'unsupported-layout' | 'nested' | 'no-commits' | 'invalid-base' | 'repository-busy' | 'path-in-use'
  | 'unknown-worktree' | 'not-managed' | 'bound-to-session' | 'dirty' | 'locked' | 'inconsistent' | 'creation-failed' | 'cleanup-failed' | 'timeout'
export class WorktreeServiceError extends Error {
  constructor(readonly code: WorktreeErrorCode, message: string, readonly details: Record<string, unknown> = {}) { super(message); this.name = 'WorktreeServiceError' }
}

export const WORKTREE_BRANCH_PREFIX = 'cas/wt-'
export const WORKTREE_EXCLUDE_ENTRY = '/.cas/worktrees/'
const EXCLUDE_EQUIVALENTS = new Set(['.cas', '/.cas', '.cas/', '/.cas/', '.cas/worktrees', '/.cas/worktrees', '.cas/worktrees/', '/.cas/worktrees/'])
const GIT_TIMEOUT_MS = 60_000
const OWNER_PREFIX = 'cas:'
/** Operations of this process on one repository, keyed by the canonical (real path) Git directory, so two spellings of one path share a queue. */
const queues = new Map<string, Promise<void>>()

// Repository configuration that must not run code during CAS's own writes. `/dev/null` is accepted by Git on every platform as "no hooks".
const WRITE_CONFIG = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotepath=false', '-c', 'protocol.allow=never', '-c', 'color.ui=false']

interface GitOutput { code: number | null; stdout: string; stderr: string }
interface Repository { root: string; commonDir: string; top: string; relativePath: string }
export interface RepositoryFacts { repoKey: string; root: string; top: string; relativePath: string; hasCommits: boolean; current: string | null; branches: string[] }
const BASE_NAME = /^[A-Za-z0-9._/-]{1,200}$/
export interface LivePorcelain { path: string; head: string | null; branch: string | null; detached: boolean; locked: boolean; lockReason: string | null; prunable: boolean; bare: boolean }
export interface ManagedWorktree { record: WorktreeRecord; live: 'present' | 'missing-directory' | 'unregistered' | 'absent'; branch: string | null; detached: boolean }
export type ReconcileOutcome = 'unchanged' | 'marked-missing' | 'admin-removed' | 'adopted' | 'restored' | 'finalized' | 'inconsistent'
export interface ReconcileResult { id: string; outcome: ReconcileOutcome; detail: string }
export interface RemoveResult { record: WorktreeRecord; branch: 'kept' | 'deleted' | 'kept-not-integrated' | 'kept-in-use' | 'absent'; unintegratedCommits: number }
export type CreationStep = 'registered' | 'exclude' | 'before-add' | 'added' | 'verified'

export const normal = (value: string) => { const resolved = path.resolve(value); return process.platform === 'win32' ? resolved.toLowerCase() : resolved }
export const same = (a: string, b: string) => normal(a) === normal(b)
export const inside = (file: string, folder: string) => { const relative = path.relative(normal(folder), normal(file)); return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative) }
const exists = (file: string) => stat(file).then(() => true, error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error })
const oneLine = (value: string, max = 1500) => value.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max)
const portable = (value: string) => value.split(path.sep).join('/')

export function worktreeService(protection: ExecutionProtection, links: () => WorktreeLinks | undefined, options: { executable?: string; beforeStep?: (step: CreationStep) => void | Promise<void>; now?: () => number } = {}) {
  const executable = options.executable ?? resolveGitExecutable()
  const store = (): WorktreeLinks => { const value = links(); if (!value) throw new Error('El registro de worktrees todavía no está disponible.'); return value }

  function git(cwd: string, args: string[], timeoutMs = GIT_TIMEOUT_MS): Promise<GitOutput> {
    return new Promise((resolve, reject) => {
      if (!executable || inside(executable, cwd)) { reject(new WorktreeServiceError('git-unavailable', 'Git no está disponible.')); return }
      const env = { ...toolEnvironment(process.env, protection), GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_EXTERNAL_DIFF: '', LC_ALL: 'C', LANG: 'C', GCM_INTERACTIVE: 'never' }
      let child: ReturnType<typeof spawn>
      try { child = spawn(executable, ['--no-pager', ...WRITE_CONFIG, ...args], { cwd, env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }) }
      catch { reject(new WorktreeServiceError('git-unavailable', 'Git no está disponible.')); return }
      let stdout = '', stderr = '', timedOut = false
      const timer = setTimeout(() => { timedOut = true; child.kill() }, timeoutMs)
      child.stdout!.on('data', (chunk: Buffer) => { if (stdout.length < 4_000_000) stdout += chunk.toString('utf8') })
      child.stderr!.on('data', (chunk: Buffer) => { if (stderr.length < 16_384) stderr += chunk.toString('utf8') })
      child.once('error', error => { clearTimeout(timer); reject(new WorktreeServiceError((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'git-unavailable' : 'creation-failed', 'No se pudo iniciar Git.')) })
      child.once('close', code => { clearTimeout(timer); if (timedOut) reject(new WorktreeServiceError('timeout', 'Git no respondió a tiempo.')); else resolve({ code, stdout, stderr }) })
    })
  }
  const ok = async (cwd: string, args: string[]) => {
    const result = await git(cwd, args)
    if (result.code !== 0) throw new WorktreeServiceError('creation-failed', `Git falló (${args.slice(0, 2).join(' ')}): ${oneLine(result.stderr) || 'sin detalle'}`)
    return result.stdout
  }

  // ---- Serialization on the shared Git directory --------------------------------------------------------------------------------------------
  // `commonDir` is always a real path (symlinks, junctions and 8.3 names resolved), so every spelling of the repository maps to the same queue and lock file.
  async function withRepository<T>(commonDir: string, work: () => Promise<T>): Promise<T> {
    const key = normal(commonDir)
    const previous = queues.get(key) ?? Promise.resolve()
    let release!: () => void
    const mine = new Promise<void>(resolve => { release = resolve })
    const tail = previous.then(() => mine)
    queues.set(key, tail)
    await previous
    let unlock: (() => Promise<void>) | undefined
    try {
      try { unlock = await acquireRepositoryLock(commonDir) } catch (error) { throw error instanceof RepositoryBusyError ? new WorktreeServiceError('repository-busy', error.message) : error }
      return await work()
    } finally { await unlock?.(); release(); if (queues.get(key) === tail) queues.delete(key) }
  }

  // ---- Repository facts ---------------------------------------------------------------------------------------------------------------------
  async function repositoryOf(folderPath: string): Promise<Repository> {
    const top = await git(folderPath, ['rev-parse', '--show-toplevel'])
    if (top.code !== 0) throw new WorktreeServiceError('not-a-repository', 'La carpeta no es un repositorio Git.')
    if ((await ok(folderPath, ['rev-parse', '--is-bare-repository'])).trim() === 'true') throw new WorktreeServiceError('unsupported-layout', 'Los repositorios sin árbol de trabajo no admiten worktrees.')
    const commonDir = await realpath((await ok(folderPath, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim())
    if (path.basename(commonDir).toLowerCase() !== '.git') throw new WorktreeServiceError('unsupported-layout', 'El repositorio usa un directorio Git separado, que todavía no admite worktrees de CAS.')
    const root = path.dirname(commonDir)
    const realTop = await realpath(top.stdout.trim())
    if (inside(realTop, path.join(root, '.cas', 'worktrees'))) throw new WorktreeServiceError('nested', 'La carpeta ya está dentro de un worktree de CAS.')
    const relative = path.relative(realTop, await realpath(folderPath))
    return { root, commonDir, top: realTop, relativePath: relative.startsWith('..') ? '' : portable(relative) }
  }
  const repositoryOfRecord = async (record: WorktreeRecord) => {
    const commonDir = record.repoKey
    const repository = await repositoryOf(path.dirname(commonDir)).catch(() => undefined)
    if (!repository || !same(repository.commonDir, commonDir)) throw new WorktreeServiceError('inconsistent', 'No se encontró el repositorio de este worktree.')
    return repository
  }

  async function listPorcelain(root: string): Promise<LivePorcelain[]> {
    const text = await ok(root, ['worktree', 'list', '--porcelain'])
    const entries: LivePorcelain[] = []
    for (const block of text.split(/\r?\n\r?\n/)) {
      const lines = block.split(/\r?\n/).filter(Boolean)
      const first = lines.find(line => line.startsWith('worktree '))
      if (!first) continue
      const field = (name: string) => lines.find(line => line === name || line.startsWith(name + ' '))
      const branch = field('branch')?.slice(7)
      entries.push({ path: path.resolve(first.slice(9)), head: field('HEAD')?.slice(5) ?? null, branch: branch?.startsWith('refs/heads/') ? branch.slice(11) : null, detached: !!field('detached'),
        locked: !!field('locked'), lockReason: field('locked')?.slice(7).trim() || null, prunable: !!field('prunable'), bare: !!field('bare') })
    }
    return entries
  }
  const tipOf = async (root: string, branch: string): Promise<string | undefined> => {
    const result = await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`])
    return result.code === 0 ? result.stdout.trim() : undefined
  }
  const managedPath = (root: string, file: string) => inside(file, path.join(root, '.cas', 'worktrees'))
  /** The administrative entry Git keeps for a linked worktree, found by the directory it points to (never by guessing from names). */
  async function adminEntryFor(commonDir: string, worktreePath: string): Promise<string | undefined> {
    const base = path.join(commonDir, 'worktrees')
    const names = await readdir(base).catch(() => [] as string[])
    for (const name of names) {
      const pointer = await readFile(path.join(base, name, 'gitdir'), 'utf8').catch(() => undefined)
      if (pointer && same(path.dirname(path.resolve(pointer.trim())), worktreePath)) return path.join(base, name)
    }
    return undefined
  }

  // ---- .git/info/exclude ----------------------------------------------------------------------------------------------------------------------
  /** Adds the entry that keeps `.cas/worktrees/` out of the project's status without touching existing lines. Returns what was appended, to undo it. */
  async function ensureExcluded(commonDir: string): Promise<{ file: string; before: number; addition: string } | undefined> {
    const file = path.join(commonDir, 'info', 'exclude')
    await mkdir(path.dirname(file), { recursive: true })
    const current = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error })
    if (current.split(/\r?\n/).some(line => EXCLUDE_EQUIVALENTS.has(line.trim()))) return undefined
    const eol = current.includes('\r\n') ? '\r\n' : '\n'
    const addition = (current && !/\r?\n$/.test(current) ? eol : '') + WORKTREE_EXCLUDE_ENTRY + eol
    const before = Buffer.byteLength(current)
    const handle = await open(file, 'a'); try { await handle.writeFile(addition) } finally { await handle.close() }
    return { file, before, addition }
  }

  const sanitizeBase = async (root: string, baseRef: unknown) => {
    if (typeof baseRef !== 'string' || !/^[A-Za-z0-9._/-]{1,200}$/.test(baseRef) || baseRef.startsWith('-') || baseRef.startsWith('/') || baseRef.endsWith('/')) throw new WorktreeServiceError('invalid-base', 'La rama base no es válida.')
    if ((await git(root, ['check-ref-format', '--branch', baseRef])).code !== 0) throw new WorktreeServiceError('invalid-base', 'La rama base no es válida.')
    const commit = await tipOf(root, baseRef)
    if (!commit) throw new WorktreeServiceError('invalid-base', `La rama local «${baseRef}» no existe o no tiene commits.`)
    return commit
  }

  /** What the life cycle (E4.4.7) reuses, so it runs Git exactly as this service does and under the same repository lock. */
  const tools = { git, ok, withRepository, repositoryOfRecord, listPorcelain, tipOf, adminEntryFor, managedPath, ensureExcluded, exists, store }

  const api = {
    tools,
    /**
     * Creates a worktree for a folder's repository from a local base branch, on a new branch with a generated unique name. All or nothing.
     * `folder` must already be a trusted folder (the caller verifies trust); its id is the registry's `source_folder_id`.
     */
    async create(folder: { folderId: string; path: string }, baseRef: string, intent: { conversationId?: string } = {}): Promise<{ worktree: WorktreeRecord; relativePath: string }> {
      const repository = await repositoryOf(folder.path)
      return withRepository(repository.commonDir, async () => {
        if ((await git(repository.root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code !== 0) throw new WorktreeServiceError('no-commits', 'El repositorio todavía no tiene commits.')
        const baseCommit = await sanitizeBase(repository.root, baseRef)
        const registry = store()
        let record: WorktreeRecord | undefined
        let target = '', branch = ''
        for (let attempt = 0; attempt < 8 && !record; attempt++) {
          const token = randomUUID().replace(/-/g, '').slice(0, 10)
          branch = WORKTREE_BRANCH_PREFIX + token
          target = path.join(repository.root, '.cas', 'worktrees', 'wt-' + token)
          if (await tipOf(repository.root, branch) || await exists(target)) continue
          record = registry.register({ repoKey: repository.commonDir, sourceFolderId: folder.folderId, path: target, branch, baseRef, ...(intent.conversationId ? { conversationId: intent.conversationId } : {}) })
        }
        if (!record) throw new WorktreeServiceError('path-in-use', 'No se pudo generar un nombre único de rama y carpeta.')
        record = registry.setState(record.id, 'creating', undefined, baseCommit)

        // What this attempt creates, in order, so that exactly that can be undone.
        const made = { dirs: [] as string[], exclude: undefined as Awaited<ReturnType<typeof ensureExcluded>>, branchPossible: false, targetPossible: false }
        try {
          await options.beforeStep?.('registered')
          for (const directory of [path.join(repository.root, '.cas'), path.join(repository.root, '.cas', 'worktrees')]) {
            if (await exists(directory)) continue
            await mkdir(directory); made.dirs.push(directory)
          }
          made.exclude = await ensureExcluded(repository.commonDir)
          await options.beforeStep?.('exclude')
          await options.beforeStep?.('before-add')
          // The branch is created first, atomically (it must not exist yet), with this record's id in its reflog; the worktree is created locked with the
          // same id as reason. Both are evidence that these resources belong to this attempt if CAS is interrupted before finishing.
          made.branchPossible = true
          await ok(repository.root, ['update-ref', '--create-reflog', '-m', OWNER_PREFIX + record.id, `refs/heads/${branch}`, baseCommit, '0000000000000000000000000000000000000000'])
          made.targetPossible = true
          await ok(repository.root, ['worktree', 'add', '--quiet', '--lock', '--reason', OWNER_PREFIX + record.id, target, branch])
          await options.beforeStep?.('added')
          const live = (await listPorcelain(repository.root)).find(entry => same(entry.path, target))
          if (!live || live.branch !== branch || live.head !== baseCommit) throw new WorktreeServiceError('creation-failed', 'Git creó el worktree, pero su estado no coincide con lo esperado.')
          if (!(await stat(target)).isDirectory()) throw new WorktreeServiceError('creation-failed', 'El directorio del worktree no existe.')
          await options.beforeStep?.('verified')
          const active = registry.setState(record.id, 'active', undefined, baseCommit)
          await git(repository.root, ['worktree', 'unlock', target]) // Done: the mark of an unfinished attempt is no longer needed. A failure here is harmless (see remove).
          return { worktree: active, relativePath: repository.relativePath }
        } catch (error) {
          const problems = await rollback(repository, record, made)
          const reason = error instanceof Error ? error.message : String(error)
          if (problems.length) {
            registry.setState(record.id, 'cleanup-error', oneLine(`${reason} · Reversión incompleta: ${problems.join('; ')}`))
            throw new WorktreeServiceError('cleanup-failed', 'No se pudo crear el worktree y la reversión quedó incompleta. Quedó registrado para revisarlo.', { id: record.id, problems })
          }
          registry.setState(record.id, 'removed', oneLine(`Creación revertida: ${reason}`))
          throw error instanceof WorktreeServiceError ? error : new WorktreeServiceError('creation-failed', `No se pudo crear el worktree: ${reason}`)
        }
      })
    },

    /**
     * Read-only facts about a folder's repository for deciding whether and from which branch a worktree can be created: nothing is written and no lock is taken.
     * Local branches are the only valid bases; the ones CAS itself created for worktrees are not offered, and neither are names `create` would refuse.
     * A detached HEAD is not an obstacle: the base is always an explicit local branch.
     */
    async inspect(folderPath: string): Promise<RepositoryFacts> {
      const repository = await repositoryOf(folderPath)
      const hasCommits = (await git(repository.root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code === 0
      const current = await git(repository.root, ['symbolic-ref', '-q', '--short', 'HEAD'])
      const refs = await git(repository.root, ['for-each-ref', '--format=%(refname)', 'refs/heads'])
      const branches = (refs.code === 0 ? refs.stdout.split(/\r?\n/) : []).filter(name => name.startsWith('refs/heads/')).map(name => name.slice(11))
        .filter(name => BASE_NAME.test(name) && !name.startsWith('-') && !name.startsWith('/') && !name.endsWith('/') && !name.startsWith(WORKTREE_BRANCH_PREFIX)).sort((a, b) => a.localeCompare(b))
      return { repoKey: repository.commonDir, root: repository.root, top: repository.top, relativePath: repository.relativePath, hasCommits,
        current: current.code === 0 ? current.stdout.trim() || null : null, branches }
    },

    /** The worktrees CAS manages for the folder's repository (with what Git and the disk say) and, read-only, the ones it does not manage. */
    async list(folderPath: string): Promise<{ repoKey: string; managed: ManagedWorktree[]; external: LivePorcelain[] }> {
      const repository = await repositoryOf(folderPath)
      return withRepository(repository.commonDir, async () => {
        const registry = store()
        const live = await listPorcelain(repository.root)
        const managed: ManagedWorktree[] = []
        for (const record of registry.list().filter(item => same(item.repoKey, repository.commonDir) && item.state !== 'removed')) {
          const entry = live.find(item => same(item.path, record.path))
          const present = await exists(record.path)
          const state = entry && present ? 'present' : entry ? 'missing-directory' : present ? 'unregistered' : 'absent'
          let current = record
          if (state === 'present') current = registry.observeBranch(record.id, entry!.branch)
          else if (record.state === 'active' && (state === 'absent' || state === 'missing-directory')) current = registry.setState(record.id, 'missing', 'No se encontró el directorio del worktree.')
          managed.push({ record: current, live: state, branch: entry?.branch ?? null, detached: !!entry?.detached })
        }
        const ours = new Set(managed.map(item => normal(item.record.path)))
        return { repoKey: repository.commonDir, managed, external: live.filter(entry => !same(entry.path, repository.root) && !ours.has(normal(entry.path))) }
      })
    },

    /**
     * Removes a worktree CAS created. Refuses worktrees that CAS does not own, that are linked to a session (unless `allowBound`), that are locked
     * or that have uncommitted changes (unless `discardChanges`). The branch is kept unless `deleteBranch` is set and it is integrated in its base.
     */
    async remove(id: string, choices: { discardChanges?: boolean; deleteBranch?: boolean; allowBound?: boolean } = {}): Promise<RemoveResult> {
      const registry = store()
      const found = registry.get(id)
      if (!found) throw new WorktreeServiceError('unknown-worktree', 'Worktree desconocido.')
      if (found.state === 'removed') throw new WorktreeServiceError('unknown-worktree', 'El worktree ya fue eliminado.')
      const repository = await repositoryOfRecord(found)
      return withRepository(repository.commonDir, async () => {
        const record = registry.get(id)!
        if (record.state === 'removed') throw new WorktreeServiceError('unknown-worktree', 'El worktree ya fue eliminado.')
        if (!managedPath(repository.root, record.path) || !record.branch.startsWith(WORKTREE_BRANCH_PREFIX)) throw new WorktreeServiceError('not-managed', 'El worktree no es administrado por CAS.')
        if (!choices.allowBound && registry.owner(id)) throw new WorktreeServiceError('bound-to-session', 'El worktree está vinculado a una sesión.')
        const live = (await listPorcelain(repository.root)).find(entry => same(entry.path, record.path))
        const present = await exists(record.path)
        const fail = (message: string, code: WorktreeErrorCode, details: Record<string, unknown> = {}) => { throw new WorktreeServiceError(code, message, details) }
        if (present && !live) { registry.setState(id, 'cleanup-error', 'La carpeta existe pero Git no la reconoce como worktree.'); return fail('La carpeta existe pero Git no la reconoce como worktree. No se eliminó nada.', 'inconsistent') }
        if (live?.locked && live.lockReason !== OWNER_PREFIX + record.id) fail('El worktree está bloqueado.', 'locked')
        if (live?.locked) await ok(repository.root, ['worktree', 'unlock', record.path]) // Only the mark CAS itself left behind.
        if (live && present) {
          const status = await ok(record.path, ['status', '--porcelain=v1', '-uall', '--ignore-submodules=all'])
          const files = status.split(/\r?\n/).filter(Boolean)
          if (files.length && !choices.discardChanges) fail('El worktree tiene cambios sin confirmar.', 'dirty', { files: files.slice(0, 50), total: files.length })
        }
        const unintegrated = await countAhead(repository.root, record)
        try {
          if (live && present) await ok(repository.root, ['worktree', 'remove', ...(choices.discardChanges ? ['--force'] : []), record.path])
          else if (live) { const entry = await adminEntryFor(repository.commonDir, record.path); if (entry) await rm(entry, { recursive: true }) }
          if (await exists(record.path)) throw new Error('La carpeta del worktree no se pudo eliminar por completo.')
        } catch (error) {
          registry.setState(id, 'cleanup-error', oneLine(error instanceof Error ? error.message : String(error)))
          throw error instanceof WorktreeServiceError ? error : new WorktreeServiceError('cleanup-failed', error instanceof Error ? error.message : 'No se pudo quitar el worktree.')
        }
        let branch: RemoveResult['branch'] = 'kept'
        const tip = await tipOf(repository.root, record.branch)
        if (!tip) branch = 'absent'
        else if (choices.deleteBranch) {
          if ((await listPorcelain(repository.root)).some(entry => entry.branch === record.branch)) branch = 'kept-in-use'
          else if ((await git(repository.root, ['merge-base', '--is-ancestor', tip, `refs/heads/${record.baseRef}`])).code === 0) {
            await ok(repository.root, ['update-ref', '-d', `refs/heads/${record.branch}`, tip]); branch = 'deleted'
          } else branch = 'kept-not-integrated'
        }
        return { record: registry.setState(id, 'removed', branch === 'deleted' ? 'Worktree y rama eliminados.' : 'Worktree eliminado; la rama se conserva.'), branch, unintegratedCommits: unintegrated }
      })
    },

    /**
     * Brings the registry and the disk back in line for the worktrees CAS owns, without deleting anything it cannot prove is its own and unneeded.
     * Worktrees of other tools are never inspected beyond listing, and Git's global `worktree prune` is never used.
     */
    async prune(folderPath: string): Promise<ReconcileResult[]> {
      const repository = await repositoryOf(folderPath)
      return withRepository(repository.commonDir, async () => {
        const registry = store()
        const results: ReconcileResult[] = []
        const live = await listPorcelain(repository.root)
        for (const record of registry.list().filter(item => same(item.repoKey, repository.commonDir) && item.state !== 'removed')) {
          const done = (outcome: ReconcileOutcome, detail: string) => results.push({ id: record.id, outcome, detail })
          if (!managedPath(repository.root, record.path)) { done('inconsistent', 'La ruta registrada no está dentro de .cas/worktrees.'); continue }
          const entry = live.find(item => same(item.path, record.path))
          const present = await exists(record.path)
          const admin = await adminEntryFor(repository.commonDir, record.path)
          const tip = await tipOf(repository.root, record.branch)
          if (record.state === 'creating') {
            const markedAsOurs = async () => (await git(repository.root, ['log', '-g', '--format=%gs', `refs/heads/${record.branch}`])).stdout.split(/\r?\n/).includes(OWNER_PREFIX + record.id)
            if (!present && !admin && !entry) {
              if (!tip) { registry.setState(record.id, 'removed', 'La creación nunca llegó a ejecutarse.'); done('finalized', 'Creación incompleta sin recursos: cerrada.'); continue }
              if (record.baseCommit && tip === record.baseCommit && await markedAsOurs()) {
                await ok(repository.root, ['update-ref', '-d', `refs/heads/${record.branch}`, tip])
                registry.setState(record.id, 'removed', 'Creación incompleta: se eliminó la rama sin commits.'); done('finalized', 'Rama sin commits eliminada y creación cerrada.'); continue
              }
              done('inconsistent', 'Existe una rama con el nombre generado que no se puede atribuir a CAS o tiene commits propios; se conserva para revisión.'); continue
            }
            if (present && entry && entry.branch === record.branch && record.baseCommit && entry.head === record.baseCommit && entry.lockReason === OWNER_PREFIX + record.id && await markedAsOurs()) {
              registry.setState(record.id, 'active', 'Creación completada tras una interrupción.', record.baseCommit)
              await git(repository.root, ['worktree', 'unlock', record.path]); done('adopted', 'Creación terminada: se activó el worktree.'); continue
            }
            done('inconsistent', 'La creación quedó a medias y no coincide con lo esperado; no se tocó nada.'); continue
          }
          if (record.state === 'cleanup-error') {
            if (!present && !admin && !entry) { registry.setState(record.id, 'removed', 'Limpieza completada.'); done('finalized', 'Sin recursos pendientes: cerrada.') } else done('inconsistent', record.detail ?? 'Limpieza pendiente.')
            continue
          }
          if (present && entry) {
            if (record.state === 'missing') { registry.setState(record.id, 'active'); done('restored', 'El directorio volvió a existir.') } else done('unchanged', 'Presente.')
            continue
          }
          if (!present) {
            if (admin) {
              // Git still lists a directory that is gone: only this worktree's own administrative entry is removed (what `prune` would do for it).
              await rm(admin, { recursive: true })
              if (record.state !== 'missing') registry.setState(record.id, 'missing', 'No se encontró el directorio del worktree.')
              done('admin-removed', 'Se quitó el registro de Git de un directorio ausente; la rama se conserva.'); continue
            }
            if (record.state !== 'missing') { registry.setState(record.id, 'missing', 'No se encontró el directorio del worktree.'); done('marked-missing', 'Directorio ausente.') } else done('unchanged', 'Ausente.')
            continue
          }
          done('inconsistent', 'La carpeta existe pero Git no la reconoce como worktree; no se tocó nada.')
        }
        return results
      })
    },
  }

  async function countAhead(root: string, record: WorktreeRecord): Promise<number> {
    if (!record.baseCommit) return 0
    const result = await git(root, ['rev-list', '--count', `${record.baseCommit}..refs/heads/${record.branch}`])
    return result.code === 0 ? Number.parseInt(result.stdout.trim(), 10) || 0 : 0
  }

  /** Undoes what one creation attempt made, newest first. Returns the problems that prevented a complete reversal. */
  async function rollback(repository: Repository, record: WorktreeRecord, made: { dirs: string[]; exclude: { file: string; before: number; addition: string } | undefined; branchPossible: boolean; targetPossible: boolean }): Promise<string[]> {
    const problems: string[] = []
    const attempt = async (what: string, work: () => Promise<void>) => { try { await work() } catch (error) { problems.push(`${what}: ${oneLine(error instanceof Error ? error.message : String(error), 200)}`) } }
    if (made.targetPossible) await attempt('worktree', async () => {
      if (!managedPath(repository.root, record.path)) throw new Error('ruta fuera de .cas/worktrees')
      const listed = (await listPorcelain(repository.root)).some(entry => same(entry.path, record.path))
      if (listed && await exists(record.path)) { const removed = await git(repository.root, ['worktree', 'remove', '--force', '--force', record.path]); if (removed.code !== 0) throw new Error(oneLine(removed.stderr)) }
      if (await exists(record.path)) await rm(record.path, { recursive: true })
      const admin = await adminEntryFor(repository.commonDir, record.path)
      if (admin) await rm(admin, { recursive: true })
    })
    if (made.branchPossible) await attempt('rama', async () => {
      const tip = await tipOf(repository.root, record.branch)
      if (!tip) return
      if (record.baseCommit && tip === record.baseCommit) await ok(repository.root, ['update-ref', '-d', `refs/heads/${record.branch}`, tip])
      else throw new Error('la rama generada tiene commits y se conserva')
    })
    if (made.exclude) await attempt('exclude', async () => {
      // Takes out exactly the text this attempt appended, wherever it now sits, and keeps anything anyone wrote before or after it.
      const { file, before, addition } = made.exclude!
      const current = await readFile(file)
      const ours = Buffer.from(addition)
      if (current.subarray(before, before + ours.length).equals(ours)) await writeFile(file, Buffer.concat([current.subarray(0, before), current.subarray(before + ours.length)]))
    })
    for (const directory of [...made.dirs].reverse()) await attempt('directorio', async () => { try { await rmdir(directory) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error } })
    return problems
  }

  return api
}
export type WorktreeService = ReturnType<typeof worktreeService>
