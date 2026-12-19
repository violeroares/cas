import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { WorkspaceSelection } from '../src/environment-contract'
import type { WorktreeDescription, WorktreeEligibility, WorktreeIneligibleReason, WorktreeOpenTarget } from '../src/worktree-contract'
import { assertWorktreePointer } from './effective-scopes'
import type { workspaces } from './workspaces'
import type { WorktreeLinks, WorktreeRecord } from './worktree-links'
import { inside, same, WorktreeServiceError, type RepositoryFacts, type WorktreeService } from './worktree-service'

/**
 * E4.4.4: turns "Worktree" on a new Code session into a real, linked worktree, and describes/opens the worktree of an existing one.
 * It orchestrates what already exists (the worktree service, the registry and the effective scopes of E4.4.3); it creates nothing by itself.
 * Everything is decided here from Main's own state: the renderer only names a selection, a base branch and a conversation, and is never trusted for
 * eligibility, trust, paths or the existence of a link.
 */
export class WorktreeSessionError extends Error { constructor(message: string) { super(message); this.name = 'WorktreeSessionError' } }

const MESSAGES: Record<WorktreeIneligibleReason, string> = {
  'no-folder': 'Elegí una carpeta para usar Worktree.',
  'not-trusted': 'La carpeta no está disponible o no tiene confianza.',
  'git-unavailable': 'Git no está disponible.',
  'not-repository': 'Worktree requiere una carpeta dentro de un repositorio Git.',
  'unsupported-layout': 'Este repositorio no admite worktrees de CAS (sin árbol de trabajo o con directorio Git separado).',
  nested: 'La carpeta ya está dentro de un worktree de CAS.',
  'multiple-repositories': 'Worktree admite un solo repositorio por sesión. La selección tiene carpetas de varios repositorios.',
  'no-commits': 'El repositorio todavía no tiene commits.',
  'no-local-branches': 'El repositorio no tiene ramas locales desde las cuales crear el worktree.',
  unavailable: 'No se pudo comprobar el repositorio.',
}
const ineligible = (reason: WorktreeIneligibleReason): WorktreeEligibility => ({ ok: false, reason, message: MESSAGES[reason] })

export interface FolderEntry { folderId: string; path: string; relativePath: string }
export type Evaluation = { ok: true; facts: RepositoryFacts; entries: FolderEntry[]; shared: number } | { ok: false; reason: WorktreeIneligibleReason; message: string }

export interface WorktreeSessionDeps {
  spaces: () => ReturnType<typeof workspaces> | undefined
  links: () => WorktreeLinks | undefined
  service: () => WorktreeService | undefined
  /** E4.4.7: reuses a released worktree of the repository before creating one. */
  claim?: (conversationId: string, repoKey: string, baseRef: string) => Promise<WorktreeRecord | undefined>
  explorer?: (directory: string) => Promise<string>
  terminal?: (directory: string) => Promise<void>
}

export function worktreeSessions(deps: WorktreeSessionDeps) {
  const need = () => {
    const spaces = deps.spaces(), links = deps.links(), service = deps.service()
    if (!spaces || !links || !service) throw new WorktreeSessionError('Los worktrees todavía no están disponibles.')
    return { spaces, links, service }
  }

  /**
   * Eligibility of a selection, from Main's trusted scopes. Folders that are not in any repository are "shared" (they keep their Local behaviour, as in
   * E4.4.3); folders of more than one repository are refused; a repository CAS cannot manage refuses the whole selection.
   */
  async function evaluate(selection: WorkspaceSelection): Promise<Evaluation> {
    const { spaces, service } = need()
    let scopes
    try { scopes = await spaces.bindLocalFileScopes(selection) } catch { return ineligible('not-trusted') as Evaluation }
    if (!scopes.length) return ineligible('no-folder') as Evaluation
    const found: Array<{ scope: (typeof scopes)[number]; facts: RepositoryFacts }> = []
    let shared = 0
    for (const scope of scopes) {
      try { found.push({ scope, facts: await service.inspect(scope.root.path) }) } catch (error) {
        const code = error instanceof WorktreeServiceError ? error.code : undefined
        if (code === 'not-a-repository') { shared++; continue }
        return ineligible(code === 'unsupported-layout' ? 'unsupported-layout' : code === 'nested' ? 'nested' : code === 'git-unavailable' ? 'git-unavailable' : 'unavailable') as Evaluation
      }
    }
    if (!found.length) return ineligible('not-repository') as Evaluation
    const facts = found[0]!.facts
    if (found.some(item => !same(item.facts.repoKey, facts.repoKey))) return ineligible('multiple-repositories') as Evaluation
    if (!facts.hasCommits) return ineligible('no-commits') as Evaluation
    if (!facts.branches.length) return ineligible('no-local-branches') as Evaluation
    return { ok: true, facts, shared, entries: found.map(item => ({ folderId: item.scope.root.folderId, path: item.scope.root.path, relativePath: item.facts.relativePath })) }
  }

  async function eligibility(selection: WorkspaceSelection): Promise<WorktreeEligibility> {
    const result = await evaluate(selection)
    if (!result.ok) return { ok: false, reason: result.reason, message: result.message }
    return { ok: true, shared: result.shared, repository: { name: path.basename(result.facts.root), current: result.facts.current, branches: result.facts.branches } }
  }

  const inflight = new Map<string, Promise<{ created: boolean }>>()

  /**
   * Makes sure the conversation has its worktree before the agent runs. An existing link always wins (a retry, a reopened session, a second send):
   * nothing is created and the renderer's preferences are ignored. Otherwise Main re-validates trust, eligibility and the base branch, adopts a worktree
   * that an interrupted earlier attempt of the same conversation left behind (never a second one) or creates it, and links every selected folder of the
   * repository in one transaction. Concurrent calls for one conversation share a single attempt.
   */
  function ensure(input: { conversationId: string; selection: WorkspaceSelection; baseRef: string; hasHistory: boolean; signal?: AbortSignal }): Promise<{ created: boolean }> {
    const { links } = need()
    if (links.bindings(input.conversationId).length) return Promise.resolve({ created: false })
    const running = inflight.get(input.conversationId)
    if (running) return running
    const attempt = (async () => {
      const { links, service } = need()
      if (links.bindings(input.conversationId).length) return { created: false }
      if (input.hasHistory) throw new WorktreeSessionError('Esta conversación ya empezó sin worktree y no se puede cambiar a Worktree. Iniciá una sesión nueva.')
      if (input.signal?.aborted) throw new WorktreeSessionError('Preparación cancelada. No se creó ningún worktree.')
      const result = await evaluate(input.selection)
      if (!result.ok) throw new WorktreeSessionError(result.message)
      if (!result.facts.branches.includes(input.baseRef)) throw new WorktreeSessionError(`La rama base «${input.baseRef}» ya no existe como rama local. Elegí otra.`)
      const first = result.entries[0]!
      const record = await adopt(input.conversationId, result, input.baseRef) ?? await deps.claim?.(input.conversationId, result.facts.repoKey, input.baseRef).catch(() => undefined) ?? await (async () => {
        if (input.signal?.aborted) throw new WorktreeSessionError('Preparación cancelada. No se creó ningún worktree.')
        try { return (await service.create({ folderId: first.folderId, path: first.path }, input.baseRef, { conversationId: input.conversationId })).worktree }
        catch (error) { throw new WorktreeSessionError(error instanceof WorktreeServiceError ? error.message : 'No se pudo crear el worktree.') }
      })()
      try { links.bind(input.conversationId, result.entries.map(entry => ({ folderId: entry.folderId, worktreeId: record.id, relativePath: entry.relativePath }))) }
      catch {
        // The worktree stays registered for this conversation: the next send adopts it instead of creating another one.
        if (links.bindings(input.conversationId).length) return { created: false }
        throw new WorktreeSessionError('El worktree se creó pero no se pudo vincular a la sesión. Se conserva y se reutilizará al enviar de nuevo.')
      }
      return { created: true }
    })().finally(() => { inflight.delete(input.conversationId) })
    inflight.set(input.conversationId, attempt)
    return attempt
  }

  /** A worktree this conversation's earlier, interrupted attempt created and never linked. Only a clean, matching, usable one is adopted. */
  async function adopt(conversationId: string, result: Extract<Evaluation, { ok: true }>, baseRef: string): Promise<WorktreeRecord | undefined> {
    const { links, service } = need()
    for (const candidate of links.intents(conversationId)) {
      let record: WorktreeRecord | undefined = candidate
      if (record.state === 'creating') {
        // The attempt died inside creation: let the service reconcile it against Git (finish, or close it if nothing was created).
        await service.prune(result.entries[0]!.path).catch(() => undefined)
        record = links.get(candidate.id)
      }
      if (!record || record.state !== 'active') continue
      if (!same(record.repoKey, result.facts.repoKey)) continue
      const usable = await assertWorktreePointer(record).then(() => stat(record!.path)).then(info => info.isDirectory(), () => false)
      if (!usable) continue
      if (record.baseRef === baseRef) return record
      // Another base branch was chosen after the interruption. This worktree was never linked, so the agent never used it: replace it.
      try { await service.remove(record.id, { discardChanges: true, deleteBranch: true }) }
      catch { throw new WorktreeSessionError('Quedó un worktree de un intento anterior con otra rama base y no se pudo reemplazar. Elegí esa misma rama o reintentá más tarde.') }
    }
    return undefined
  }

  /** The directory the conversation runs in, from its registered link. Nothing from the renderer takes part in the path. */
  async function effective(conversationId: string): Promise<{ record: WorktreeRecord; directory: string; folders: number } | undefined> {
    const { links } = need()
    const bindings = links.bindings(conversationId)
    if (!bindings.length) return undefined
    const record = links.get(bindings[0]!.worktreeId)
    if (!record) throw new WorktreeSessionError('El worktree de esta sesión no está registrado.')
    return { record, directory: path.join(record.path, ...bindings[0]!.relativePath.split('/').filter(Boolean)), folders: bindings.length }
  }

  async function describe(conversationId: string): Promise<WorktreeDescription> {
    let found
    try { found = await effective(conversationId) } catch (error) { return { linked: true, usable: false, state: 'removed', message: (error as Error).message, branch: '', baseRef: '', baseCommit: null, observedBranch: null, path: '', root: '', folders: 0 } }
    if (!found) return { linked: false }
    const { record, directory, folders } = found
    const checkout = need().links.checkout(conversationId)
    // E4.4.7: released, or handed to another session since. It gets a directory again on the next send; the old path is not shown as its own.
    if (checkout && (record.owner !== conversationId || record.state === 'kept' || record.state === 'missing' && record.owner === conversationId)) {
      return { linked: true, usable: false, released: true as const, state: 'kept', branch: checkout.branch, baseRef: checkout.baseRef, baseCommit: checkout.baseCommit, observedBranch: null, path: '', root: '', folders }
    }
    let message: string | undefined
    if (record.state !== 'active') message = 'El worktree de esta sesión no está activo.'
    else {
      try { await assertWorktreePointer(record); if (!(await stat(directory)).isDirectory()) throw new Error('No existe.') }
      catch { message = 'El worktree de esta sesión no está disponible.' }
    }
    return { linked: true, usable: !message, state: record.state, ...(message ? { message } : {}), branch: record.branch, baseRef: record.baseRef, baseCommit: record.baseCommit,
      observedBranch: record.observedBranch, path: directory, root: record.path, folders }
  }

  /** Opens the worktree in the user's Explorer or terminal. The path is rebuilt from the registered link and re-validated here. */
  async function open(conversationId: string, target: WorktreeOpenTarget): Promise<void> {
    const found = await effective(conversationId)
    if (!found) throw new WorktreeSessionError('Esta sesión no usa un worktree.')
    const { record, directory } = found
    if (record.state !== 'active' || record.owner !== conversationId) throw new WorktreeSessionError('El worktree de esta sesión no está activo.')
    await assertWorktreePointer(record).catch(() => { throw new WorktreeSessionError('El worktree de esta sesión no está disponible.') })
    const reserved = path.join(path.dirname(record.repoKey), '.cas', 'worktrees')
    const real = await realpath(directory).catch(() => undefined), root = await realpath(record.path).catch(() => undefined)
    if (!real || !root || !inside(root, reserved) || (!same(real, root) && !inside(real, root)) || !(await stat(real)).isDirectory()) throw new WorktreeSessionError('El worktree de esta sesión no está disponible.')
    if (target === 'explorer') {
      if (!deps.explorer) throw new WorktreeSessionError('No se puede abrir el Explorador.')
      const failure = await deps.explorer(real)
      if (failure) throw new WorktreeSessionError('No se pudo abrir el Explorador.')
    } else {
      if (!deps.terminal) throw new WorktreeSessionError('No se puede abrir una terminal.')
      try { await deps.terminal(real) } catch (error) { throw new WorktreeSessionError(error instanceof Error ? error.message : 'No se pudo abrir la terminal.') }
    }
  }

  /** Shows one of the selection's folders in the Explorer. The path comes from the trusted, re-verified registry, never from the renderer. */
  async function reveal(selection: WorkspaceSelection, folderId?: string, target: WorktreeOpenTarget = 'explorer'): Promise<void> {
    const { spaces } = need()
    if (target === 'terminal' ? !deps.terminal : !deps.explorer) throw new WorktreeSessionError(target === 'terminal' ? 'No se puede abrir una terminal.' : 'No se puede abrir el Explorador.')
    let scopes
    try { scopes = await spaces.bindLocalFileScopes(selection) } catch { throw new WorktreeSessionError('La carpeta no está disponible o no tiene confianza.') }
    const scope = folderId ? scopes.find(item => item.root.folderId === folderId) : scopes[0]
    if (!scope) throw new WorktreeSessionError('La carpeta no pertenece a la selección.')
    if (target === 'terminal') {
      try { await deps.terminal!(scope.root.path) } catch (error) { throw new WorktreeSessionError(error instanceof Error ? error.message : 'No se pudo abrir la terminal.') }
      return
    }
    const failure = await deps.explorer!(scope.root.path)
    if (failure) throw new WorktreeSessionError('No se pudo abrir el Explorador.')
  }

  return { eligibility, ensure, describe, open, reveal }
}
export type WorktreeSessions = ReturnType<typeof worktreeSessions>
