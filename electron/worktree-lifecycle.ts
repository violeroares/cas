/**
 * E4.4.7: releasing the worktree of an archived or deleted session and giving a session a worktree again.
 *
 * A session keeps what it works on (branch and commit). The directory is only assigned to it: once released, its folder stays on disk on a detached
 * HEAD, branches are never deleted and the next session of the repository may take it. Nothing is discarded that the user was not shown, nothing is
 * forced, and whatever cannot be released safely stays registered with the reason.
 */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readlink, realpath, rm, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { assertWorktreePointer } from './effective-scopes'
import type { SessionCheckout, WorktreeLinks, WorktreeRecord } from './worktree-links'
import { inside, same, WorktreeServiceError, type WorktreeService } from './worktree-service'
import type { PendingFile, RetainedReason } from '../src/worktree-contract'

export class WorktreeLifecycleError extends Error { constructor(message: string) { super(message); this.name = 'WorktreeLifecycleError' } }

export interface ReleasePreview {
  linked: boolean
  files: PendingFile[]
  total: number
  /** Identifies exactly what was shown: files, their state and their content. */
  fingerprint: string
  /** The worktree cannot be released, so nothing will be discarded. */
  blocked?: RetainedReason
  /** The files are those of the directory of a session without a folder, not of a worktree. */
  folder?: true
}
export type ReleaseResult = { released: true; retained?: RetainedReason } | { released: false; blocked: RetainedReason } | { released: false; changed: ReleasePreview }
export interface Recovery { from: string; to: string; branch: string; detached: boolean }

export interface LifecycleDeps {
  links: () => WorktreeLinks | undefined
  service: () => WorktreeService | undefined
  /** True while a process CAS started may still be using the directory. */
  busy?: (directory: string) => boolean
  /** A directory stopped belonging to a session: whatever was saved for running inside it ends. */
  released?: (directory: string) => void
  /** Test seam: interrupts between steps. */
  step?: (name: 'discarded' | 'detached' | 'reserved' | 'checked-out') => void | Promise<void>
}

const MAX_SHOWN = 200
const split = (text: string) => text.split('\0').filter(Boolean)
const exists = (file: string) => lstat(file).then(() => true, () => false)

export function worktreeLifecycle(deps: LifecycleDeps) {
  const need = () => {
    const links = deps.links(), service = deps.service()
    if (!links || !service) throw new WorktreeLifecycleError('Los worktrees todavía no están disponibles.')
    return { links, service, tools: service.tools }
  }

  /** The directory the session holds, if it still holds one. */
  function assigned(conversationId: string): { record: WorktreeRecord; checkout: SessionCheckout } | undefined {
    const { links } = need()
    const binding = links.bindings(conversationId)[0]
    const record = binding && links.get(binding.worktreeId), checkout = links.checkout(conversationId)
    return record && checkout && record.owner === conversationId && record.state === 'active' ? { record, checkout } : undefined
  }

  const adminDirectory = async (record: Pick<WorktreeRecord, 'path'>) => path.resolve((await readFile(path.join(record.path, '.git'), 'utf8')).replace(/^gitdir: /, '').trim())

  /** Every parent of a listed file is a real directory inside the worktree: a junction or link there would make a removal reach outside. */
  async function reachedThroughLinks(root: string, file: string): Promise<boolean> {
    const parts = file.split('/').filter(Boolean)
    let current = root
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part)
      const info = await lstat(current).catch(() => undefined)
      if (!info) return false
      if (info.isSymbolicLink() || !same(await realpath(current), current)) return true
    }
    return false
  }

  async function contentOf(file: string): Promise<string> {
    const info = await lstat(file).catch(() => undefined)
    if (!info) return 'absent'
    if (info.isSymbolicLink()) return 'link:' + await readlink(file)
    if (!info.isFile()) return 'other'
    return createHash('sha256').update(await readFile(file)).digest('hex')
  }

  interface Inspection extends ReleasePreview { tracked: string[]; untracked: string[]; ignored: boolean }

  async function inspect(record: WorktreeRecord): Promise<Inspection> {
    const { tools } = need()
    const result: Inspection = { linked: true, files: [], total: 0, fingerprint: '', tracked: [], untracked: [], ignored: false }
    const blocked = (reason: RetainedReason) => ({ ...result, blocked: reason })
    try { await assertWorktreePointer(record) } catch { return blocked('pointer') }
    if (deps.busy?.(record.path)) return blocked('processes')
    const admin = await adminDirectory(record)
    for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply', 'index.lock']) {
      if (await exists(path.join(admin, marker))) return blocked('in-progress')
    }
    const repository = await tools.repositoryOfRecord(record)
    const listed = (await tools.listPorcelain(repository.root)).find(entry => same(entry.path, record.path))
    if (!listed) return blocked('pointer')
    if (listed.locked && listed.lockReason !== 'cas:' + record.id) return blocked('locked')
    const staged = split(await tools.ok(record.path, ['ls-files', '-s', '-z']))
    if (staged.some(line => line.startsWith('160000 '))) return blocked('submodules')
    // Entries marked assume-unchanged or skip-worktree hide changes from status.
    if (split(await tools.ok(record.path, ['ls-files', '-v', '-z'])).some(line => /^[a-zS] /.test(line))) return blocked('hidden')
    const status = split(await tools.ok(record.path, ['status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--ignore-submodules=none']))
    result.ignored = split(await tools.ok(record.path, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'])).length > 0
    const hash = createHash('sha256').update((await tools.ok(record.path, ['rev-parse', 'HEAD'])).trim()).update(await tools.ok(record.path, ['diff', '--cached', '--raw', '--no-abbrev', '-z']))
    for (const entry of status.sort()) {
      const code = entry.slice(0, 2), file = entry.slice(3)
      if (/^(?:DD|AU|UD|UA|DU|AA|UU)$/.test(code)) return blocked('in-progress')
      if (file.endsWith('/')) return blocked('nested-repository')
      if (await reachedThroughLinks(record.path, file)) return blocked('links')
      hash.update('\0' + code + '\0' + file + '\0' + await contentOf(path.join(record.path, file)))
      const untracked = code === '??'
      ;(untracked ? result.untracked : result.tracked).push(file)
      result.files.push({ path: file, status: untracked || code.startsWith('A') ? 'new' : code.includes('D') ? 'deleted' : 'modified' })
    }
    result.total = result.files.length
    result.files = result.files.slice(0, MAX_SHOWN)
    result.fingerprint = hash.digest('hex')
    return result
  }

  const shown = ({ tracked: _tracked, untracked: _untracked, ignored: _ignored, ...preview }: Inspection): ReleasePreview => preview

  /** Removes exactly the listed changes, file by file. No `git clean`, no `--force`. */
  async function discard(record: WorktreeRecord, inspection: Inspection) {
    const { tools } = need()
    for (let at = 0; at < inspection.tracked.length; at += 50) {
      await tools.ok(record.path, ['--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', '--', ...inspection.tracked.slice(at, at + 50)])
    }
    for (const file of inspection.untracked) {
      const target = path.join(record.path, file)
      if (!inside(target, record.path) || await reachedThroughLinks(record.path, file)) throw new WorktreeLifecycleError('Un archivo del worktree cambió de lugar. No se siguió descartando.')
      await unlink(target).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error })
      // Directories the removed file leaves empty; rmdir never removes one with content.
      for (let parent = path.dirname(target); inside(parent, record.path); parent = path.dirname(parent)) {
        if (!await rmdir(parent).then(() => true, () => false)) break
      }
    }
  }

  /** What archiving or deleting the session would discard. Reads only. */
  async function preview(conversationId: string): Promise<ReleasePreview> {
    const held = assigned(conversationId)
    if (!held) return { linked: false, files: [], total: 0, fingerprint: '' }
    if (!await exists(held.record.path)) return { linked: true, files: [], total: 0, fingerprint: '' }
    const { tools } = need()
    const repository = await tools.repositoryOfRecord(held.record)
    return tools.withRepository(repository.commonDir, async () => shown(await inspect(held.record)))
  }

  /**
   * Frees the session's worktree. Pending changes are discarded only if `consent` is the fingerprint of exactly what is there now; otherwise the
   * current list is returned to be shown again.
   */
  async function release(conversationId: string, consent?: string): Promise<ReleaseResult> {
    const held = assigned(conversationId)
    if (!held) return { released: true }
    const { record } = held
    const { links, tools } = need()
    // A missing directory has nothing to discard; it is recovered into another one if the session continues.
    if (!await exists(record.path)) return { released: true }
    const repository = await tools.repositoryOfRecord(record)
    return tools.withRepository(repository.commonDir, async () => {
      const inspection = await inspect(record)
      if (inspection.blocked) return { released: false, blocked: inspection.blocked }
      if (inspection.total) {
        if (consent !== inspection.fingerprint) return { released: false, changed: shown(inspection) }
        await discard(record, inspection)
        await deps.step?.('discarded')
        const left = await inspect(record)
        if (left.blocked || left.total) return { released: false, changed: shown(left) }
      }
      const checkout = links.checkout(conversationId)!
      const head = (await tools.ok(record.path, ['rev-parse', 'HEAD'])).trim()
      const symbolic = await tools.git(record.path, ['symbolic-ref', '-q', '--short', 'HEAD'])
      const branch = symbolic.code === 0 ? symbolic.stdout.trim() : undefined
      // After an interrupted release the worktree is already detached: the branch saved then is the session's.
      if (!(checkout.pending && !branch)) {
        let savedRef = checkout.savedRef
        if (!branch) {
          const reachable = (await tools.ok(record.path, ['for-each-ref', '--count=1', '--format=%(refname)', '--contains', head, 'refs/heads', 'refs/cas'])).trim()
          if (!reachable) {
            savedRef = `refs/cas/saved/${conversationId}/${head}`
            await tools.ok(record.path, ['update-ref', savedRef, head])
          }
        }
        links.saveCheckout(conversationId, { branch: branch ?? checkout.branch, head, detached: !branch, savedRef, pending: true,
          paths: [...checkout.paths.filter(item => !same(item, record.path)), record.path] })
      }
      if (branch) await tools.ok(record.path, ['switch', '--detach', '--quiet'])
      await deps.step?.('detached')
      // Ignored files (secrets, dependencies) are neither removed nor shared: the directory waits for its own session.
      const retained: RetainedReason | null = inspection.ignored ? 'ignored' : null
      deps.released?.(record.path)
      links.free(record.id, retained)
      links.saveCheckout(conversationId, { pending: false })
      return { released: true, ...(retained ? { retained } : {}) }
    })
  }

  /** A deleted session that could not be released keeps its directory out of circulation, with the reason. */
  function retain(conversationId: string, reason: RetainedReason) {
    const held = assigned(conversationId)
    if (held) need().links.free(held.record.id, reason)
  }

  /** Released directories: only ones still on a detached HEAD, so none is ever taken off a branch. */
  const free = (live: Array<{ path: string; detached: boolean }>) => need().links.list()
    .filter(item => item.state === 'kept' && !item.retained && live.some(entry => entry.detached && same(entry.path, item.path)))

  async function reusable(record: WorktreeRecord, commonDir: string, own: boolean) {
    if (!same(record.repoKey, commonDir) || !await exists(record.path) || deps.busy?.(record.path)) return false
    const inspection = await inspect(record)
    return !inspection.blocked && !inspection.total && (own || !inspection.ignored)
  }

  /** For a session that starts now: a released directory of the repository with a new branch from `baseRef`, if there is one. */
  async function claim(conversationId: string, repoKey: string, baseRef: string): Promise<WorktreeRecord | undefined> {
    const { links, tools } = need()
    if (!links.list().some(item => item.state === 'kept' && !item.retained && same(item.repoKey, repoKey))) return undefined
    return tools.withRepository(repoKey, async () => {
      const repository = await tools.repositoryOfRecord({ repoKey } as WorktreeRecord)
      const baseCommit = await tools.tipOf(repository.root, baseRef)
      if (!baseCommit) return undefined
      for (const candidate of free(await tools.listPorcelain(repository.root))) {
        if (!await reusable(candidate, repoKey, false)) continue
        const branch = 'cas/wt-' + randomUUID().replace(/-/g, '').slice(0, 10)
        links.reserve(candidate.id, conversationId)
        await tools.ok(repository.root, ['update-ref', '--create-reflog', '-m', 'cas:' + candidate.id, `refs/heads/${branch}`, baseCommit, '0'.repeat(40)])
        const moved = await tools.git(candidate.path, ['checkout', '--quiet', '--no-overwrite-ignore', branch])
        if (moved.code !== 0) { await tools.git(repository.root, ['update-ref', '-d', `refs/heads/${branch}`, baseCommit]); continue }
        links.assign(conversationId, candidate.id, branch, { baseRef, baseCommit })
        return links.get(candidate.id)
      }
      return undefined
    })
  }

  /**
   * Gives the session a usable directory before it runs: its own if it still holds it, otherwise the one it had if nobody took it, another free one
   * of the same repository or a new one, with its branch or commit checked out. It never resolves to the original folder.
   */
  async function recover(conversationId: string): Promise<Recovery | undefined> {
    const { links, tools } = need()
    const binding = links.bindings(conversationId)[0]
    if (!binding) return undefined
    const previous = links.get(binding.worktreeId), saved = links.checkout(conversationId)
    if (!previous || !saved) throw new WorktreeLifecycleError('El worktree de esta sesión no está registrado.')
    const present = await exists(previous.path)
    const held = previous.owner === conversationId && previous.state === 'active'
    if (held && present && !saved.pending) return undefined
    if (previous.owner === conversationId && !['active', 'kept', 'missing'].includes(previous.state)) throw new WorktreeLifecycleError('El worktree de esta sesión no está disponible.')
    const repository = await tools.repositoryOfRecord(previous).catch(() => { throw new WorktreeLifecycleError('No se encontró el repositorio de esta sesión. No se usará la carpeta original en su lugar.') })

    return tools.withRepository(repository.commonDir, async () => {
      let checkout = links.checkout(conversationId)!
      const root = repository.root
      // A directory deleted outside CAS while the session held it: what Git still records about it says where the session was.
      if (previous.owner === conversationId && !present) {
        deps.released?.(previous.path)
        const admin = await tools.adminEntryFor(repository.commonDir, previous.path)
        if (admin) {
          const head = (await readFile(path.join(admin, 'HEAD'), 'utf8').catch(() => '')).trim()
          if (head.startsWith('ref: refs/heads/')) checkout = { ...checkout, branch: head.slice(16), detached: false, head: null }
          else if (/^[0-9a-f]{40,64}$/.test(head)) {
            const savedRef = `refs/cas/saved/${conversationId}/${head}`
            await tools.ok(root, ['update-ref', savedRef, head])
            checkout = { ...checkout, detached: true, head, savedRef }
          }
          await rm(admin, { recursive: true })
        } else if (previous.observedAt !== null && previous.observedBranch) checkout = { ...checkout, branch: previous.observedBranch, detached: false }
        links.saveCheckout(conversationId, { branch: checkout.branch, detached: checkout.detached, head: checkout.head, savedRef: checkout.savedRef, paths: [...checkout.paths, previous.path] })
        if (links.get(previous.id)!.state !== 'missing') links.setState(previous.id, 'missing', 'No se encontró el directorio del worktree.')
      }
      // The same repository and the same work must still be there.
      const wanted = checkout.detached ? checkout.head : await tools.tipOf(root, checkout.branch)
      if (checkout.detached ? !wanted || (await tools.git(root, ['cat-file', '-e', wanted + '^{commit}'])).code !== 0 : !wanted) {
        throw new WorktreeLifecycleError(checkout.detached ? 'El commit de esta sesión ya no existe en el repositorio.' : `La rama «${checkout.branch}» de esta sesión ya no existe.`)
      }
      if (checkout.head && (await tools.git(root, ['cat-file', '-e', checkout.head + '^{commit}'])).code !== 0) throw new WorktreeLifecycleError('El repositorio no contiene el trabajo de esta sesión.')
      if (checkout.baseCommit && (await tools.git(root, ['cat-file', '-e', checkout.baseCommit + '^{commit}'])).code !== 0) throw new WorktreeLifecycleError('El repositorio no es el de esta sesión.')

      const live = await tools.listPorcelain(root)
      const usable = (record: WorktreeRecord, own: boolean) => reusable(record, repository.commonDir, own)
      // An interrupted release left the session holding a detached directory: it only needs its branch back.
      let target: WorktreeRecord | undefined = previous.owner === conversationId && await exists(previous.path) && ['active', 'kept'].includes(previous.state) && await usable(previous, true) ? previous : undefined
      if (!target && previous.owner === conversationId && await exists(previous.path) && previous.state !== 'missing') {
        throw new WorktreeLifecycleError('El worktree anterior de esta sesión tiene cambios o un estado que impide retomarlo. No se tocó nada.')
      }
      const elsewhere = !checkout.detached && live.some(entry => entry.branch === checkout.branch && (!target || !same(entry.path, target.path)))
      if (elsewhere) throw new WorktreeLifecycleError(`La rama «${checkout.branch}» está en uso en otro directorio. Liberala y volvé a enviar.`)
      if (!target) {
        for (const candidate of free(live)) if (await usable(candidate, false)) { target = candidate; break }
      }
      if (!target) {
        const token = randomUUID().replace(/-/g, '').slice(0, 10)
        const directory = path.join(root, '.cas', 'worktrees', 'wt-' + token)
        await tools.ensureExcluded(repository.commonDir)
        await mkdir(path.dirname(directory), { recursive: true })
        const record = links.register({ repoKey: repository.commonDir, sourceFolderId: previous.sourceFolderId, path: directory, branch: checkout.branch, baseRef: checkout.baseRef })
        links.setState(record.id, 'creating', undefined, checkout.baseCommit ?? wanted!)
        try { await tools.ok(root, ['worktree', 'add', '--quiet', '--detach', directory, wanted!]) }
        catch (error) {
          if (!await exists(directory)) links.setState(record.id, 'removed', 'Creación revertida.')
          throw error
        }
        links.setState(record.id, 'active', undefined, checkout.baseCommit ?? wanted!)
        links.setState(record.id, 'kept')
        target = links.get(record.id)!
      }
      links.reserve(target.id, conversationId)
      await deps.step?.('reserved')
      // `checkout` rather than `switch`: it can be told not to overwrite ignored files.
      const moved = await tools.git(target.path, ['checkout', '--quiet', '--no-overwrite-ignore', ...(checkout.detached ? ['--detach', wanted!] : [checkout.branch])])
      if (moved.code !== 0) throw new WorktreeServiceError('creation-failed', 'Git no permitió recuperar la rama en el worktree. No se forzó nada.')
      await deps.step?.('checked-out')
      for (const entry of links.bindings(conversationId)) {
        const directory = path.join(target.path, ...entry.relativePath.split('/').filter(Boolean))
        if (!await exists(directory)) throw new WorktreeLifecycleError(`La carpeta «${entry.relativePath}» no existe en lo recuperado.`)
      }
      const from = checkout.paths.at(-1) ?? previous.path
      const recovery = same(from, target.path) ? undefined : { from, to: target.path, branch: checkout.branch, detached: checkout.detached }
      links.assign(conversationId, target.id, checkout.branch)
      links.saveCheckout(conversationId, { pending: false, ...(recovery ? { notice: recoveryNotice(recovery), paths: [...checkout.paths.filter(item => !same(item, from)), from] } : {}) })
      return recovery
    })
  }

  return { preview, release, retain, recover, claim }
}

export const recoveryNotice = (recovery: Recovery) => `El worktree anterior de esta sesión ya no está disponible, así que ahora se ejecuta en \`${recovery.to}\` sobre ${recovery.detached ? 'el commit guardado (HEAD desacoplado)' : `\`${recovery.branch}\``}. Los archivos sin confirmar no se trasladaron.`
export type WorktreeLifecycle = ReturnType<typeof worktreeLifecycle>
