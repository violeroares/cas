import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './database'

/**
 * E4.4.1: persistence of the link between a session, its repositories and the worktrees CAS manages for it, and the resolution of the
 * effective working directory. SQLite is the source of truth. Only worktrees created by CAS are ever registered; worktrees made by
 * other applications or by the user are never read, changed or pruned from here.
 *
 * States:
 *  - creating:      the intent was recorded but creation did not finish (incomplete creation, to be reconciled conservatively)
 *  - active:        usable
 *  - kept:          kept on disk without a session
 *  - missing:       absent from disk (deleted outside CAS)
 *  - cleanup-error: removal or rollback failed; the diagnostic stays in `detail`
 *  - removed:       removed by CAS (terminal)
 */
export type WorktreeState = 'creating' | 'active' | 'kept' | 'missing' | 'cleanup-error' | 'removed'
export interface WorktreeRecord {
  id: string; repoKey: string; sourceFolderId: string; path: string; branch: string; baseRef: string; baseCommit: string | null
  state: WorktreeState; detail: string | null; observedBranch: string | null; observedAt: number | null; createdAt: number; updatedAt: number
  /** E4.4.7: the session the directory is assigned to (kept after releasing, so it can return to it), the assignment number and why nobody else may take it. */
  owner: string | null; generation: number; retained: string | null
}
/** What a session works on, apart from the directory it was last given. */
export interface SessionCheckout {
  branch: string; baseRef: string; baseCommit: string | null; head: string | null; detached: boolean; savedRef: string | null
  /** A release was interrupted between leaving the branch and freeing the directory. */
  pending: boolean
  /** Directories the session ran in before. */
  paths: string[]
  notice: string | null
}
export interface WorktreeBinding { folderId: string; worktreeId: string; relativePath: string; position: number }
export interface EffectiveDirectory { folderId: string; path: string; effectivePath: string; worktreeId?: string }

/** A session bound to a worktree that cannot be used. The session is never redirected to the original repository. */
export class WorktreeUnavailableError extends Error {
  constructor(readonly state: WorktreeState | 'unsupported', message: string) { super(message); this.name = 'WorktreeUnavailableError' }
}

const TRANSITIONS: Readonly<Record<WorktreeState, readonly WorktreeState[]>> = {
  creating: ['active', 'missing', 'cleanup-error', 'removed'],
  active: ['kept', 'missing', 'cleanup-error', 'removed'],
  kept: ['active', 'missing', 'cleanup-error', 'removed'],
  missing: ['active', 'kept', 'cleanup-error', 'removed'],
  'cleanup-error': ['active', 'kept', 'missing', 'removed'],
  removed: [],
}
const MESSAGES: Readonly<Record<Exclude<WorktreeState, 'active'>, string>> = {
  creating: 'La creación del worktree de esta sesión quedó incompleta. No se usará la carpeta original en su lugar.',
  kept: 'El worktree de esta sesión se conserva sin sesión activa. No se usará la carpeta original en su lugar.',
  missing: 'El worktree de esta sesión ya no existe en el disco. No se usará la carpeta original en su lugar.',
  'cleanup-error': 'Falló la limpieza del worktree de esta sesión. No se usará la carpeta original en su lugar.',
  removed: 'El worktree de esta sesión fue eliminado. No se usará la carpeta original en su lugar.',
}

interface Row {
  id: string; repo_key: string; source_folder_id: string; path: string; branch: string; base_ref: string; base_commit: string | null; state: WorktreeState
  detail: string | null; observed_branch: string | null; observed_at: number | null; created_at: number; updated_at: number; owner: string | null; generation: number; retained: string | null
}
const record = (row: Row): WorktreeRecord => ({ id: row.id, repoKey: row.repo_key, sourceFolderId: row.source_folder_id, path: row.path, branch: row.branch, baseRef: row.base_ref,
  baseCommit: row.base_commit, state: row.state, detail: row.detail, observedBranch: row.observed_branch, observedAt: row.observed_at, createdAt: row.created_at, updatedAt: row.updated_at, owner: row.owner, generation: row.generation, retained: row.retained })

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f]/.test(value)
/** A path relative to the worktree root, in portable form: empty for the root, never absolute, never leaving the worktree. */
export function validRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1024 || /[\u0000-\u001f\\]/.test(value)) return false
  if (value === '') return true
  return !path.posix.isAbsolute(value) && !/^[A-Za-z]:/.test(value) && value.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

/** Whether the branch the worktree is on still matches the one CAS created for it (an external `switch` or a detached HEAD changes it). */
export function branchCoherence(record: Pick<WorktreeRecord, 'branch' | 'observedBranch' | 'observedAt'>): 'unknown' | 'match' | 'changed' | 'detached' {
  if (record.observedAt === null) return 'unknown'
  if (record.observedBranch === null) return 'detached'
  return record.observedBranch === record.branch ? 'match' : 'changed'
}

export function worktreeLinks(db: DatabaseSync, now: () => number = Date.now) {
  const get = (id: string): WorktreeRecord | undefined => { const row = db.prepare('SELECT * FROM worktrees WHERE id = ?').get(id) as unknown as Row | undefined; return row && record(row) }

  const api = {
    get,
    /** Worktrees CAS started creating for a conversation that are still usable, oldest first. A first send that was interrupted finds its worktree here. */
    intents(conversationId: string): WorktreeRecord[] {
      return (db.prepare("SELECT w.* FROM worktrees w JOIN worktree_intents i ON i.worktree_id = w.id WHERE i.conversation_id = ? AND w.state IN ('creating', 'active') ORDER BY w.created_at, w.id")
        .all(conversationId) as unknown as Row[]).map(record)
    },
    list(): WorktreeRecord[] { return (db.prepare('SELECT * FROM worktrees ORDER BY created_at, id').all() as unknown as Row[]).map(record) },
    /** Worktrees whose creation was recorded but never confirmed. Reconciliation must verify them against Git before touching anything. */
    incomplete(): WorktreeRecord[] { return (db.prepare("SELECT * FROM worktrees WHERE state = 'creating' ORDER BY created_at, id").all() as unknown as Row[]).map(record) },

    /** Records the intent to create a worktree before Git is asked to. */
    register(input: { repoKey: string; sourceFolderId: string; path: string; branch: string; baseRef: string; conversationId?: string }, id: string = randomUUID()): WorktreeRecord {
      if (!UUID.test(id) || !UUID.test(input.sourceFolderId) || !text(input.repoKey, 4096) || !text(input.path, 4096) || !path.isAbsolute(input.path) || !text(input.branch, 255) || !text(input.baseRef, 255)) {
        throw new Error('Datos de worktree inválidos.')
      }
      const at = now()
      if (input.conversationId !== undefined && !text(input.conversationId, 128)) throw new Error('Datos de worktree inválidos.')
      transaction(db, () => {
        db.prepare("INSERT INTO worktrees (id, repo_key, source_folder_id, path, branch, base_ref, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'creating', ?, ?)")
          .run(id, input.repoKey, input.sourceFolderId, path.normalize(input.path), input.branch, input.baseRef, at, at)
        if (input.conversationId !== undefined) db.prepare('INSERT INTO worktree_intents (worktree_id, conversation_id) VALUES (?, ?)').run(id, input.conversationId)
      })
      return get(id)!
    },

    /** Moves a worktree to another state. Transitions out of `removed` and unknown jumps are refused. */
    setState(id: string, state: WorktreeState, detail?: string, baseCommit?: string): WorktreeRecord {
      return transaction(db, () => {
        const current = get(id)
        if (!current) throw new Error('Worktree desconocido.')
        if (current.state !== state && !TRANSITIONS[current.state].includes(state)) throw new Error(`Transición de worktree no permitida: ${current.state} → ${state}.`)
        if (state === 'active' && !(baseCommit ?? current.baseCommit)) throw new Error('Un worktree activo necesita su commit base.')
        db.prepare('UPDATE worktrees SET state = ?, detail = ?, base_commit = COALESCE(?, base_commit), updated_at = ? WHERE id = ?')
          .run(state, detail && text(detail, 2000) ? detail : null, baseCommit && text(baseCommit, 128) ? baseCommit : null, now(), id)
        return get(id)!
      })
    },

    /** Stores the branch actually checked out (null: detached HEAD) without changing the one CAS expects. */
    observeBranch(id: string, observed: string | null): WorktreeRecord {
      if (observed !== null && !text(observed, 255)) throw new Error('Rama observada inválida.')
      const result = db.prepare('UPDATE worktrees SET observed_branch = ?, observed_at = ? WHERE id = ?').run(observed, now(), id)
      if (!result.changes) throw new Error('Worktree desconocido.')
      return get(id)!
    },

    /**
     * Links a session to worktrees, one entry per selected folder that lives in a repository using a worktree. Several folders of the same
     * repository share a worktree and keep their own relative path. A worktree belongs to a single session.
     */
    bind(conversationId: string, entries: ReadonlyArray<{ folderId: string; worktreeId: string; relativePath: string }>): void {
      if (!text(conversationId, 128) || !entries.length || entries.length > 100) throw new Error('Vinculación de worktree inválida.')
      transaction(db, () => {
        if (db.prepare('SELECT 1 FROM session_worktrees WHERE conversation_id = ?').get(conversationId)) throw new Error('La sesión ya tiene worktrees vinculados.')
        const seen = new Set<string>()
        entries.forEach((entry, position) => {
          if (!UUID.test(entry.folderId) || !UUID.test(entry.worktreeId) || !validRelativePath(entry.relativePath) || seen.has(entry.folderId)) throw new Error('Vinculación de worktree inválida.')
          seen.add(entry.folderId)
          const worktree = get(entry.worktreeId)
          if (!worktree || (worktree.state !== 'creating' && worktree.state !== 'active')) throw new Error('El worktree no se puede vincular.')
          if (worktree.owner && worktree.owner !== conversationId) throw new Error('El worktree ya pertenece a otra sesión.')
          if (position === 0) {
            db.prepare('UPDATE worktrees SET owner = ?, generation = generation + 1 WHERE id = ?').run(conversationId, entry.worktreeId)
            db.prepare('INSERT OR REPLACE INTO session_checkouts (conversation_id, branch, base_ref, base_commit) VALUES (?, ?, ?, ?)').run(conversationId, worktree.branch, worktree.baseRef, worktree.baseCommit)
          }
          db.prepare('INSERT INTO session_worktrees (conversation_id, folder_id, worktree_id, relative_path, position) VALUES (?, ?, ?, ?, ?)')
            .run(conversationId, entry.folderId, entry.worktreeId, entry.relativePath, position)
        })
      })
    },

    bindings(conversationId: string): WorktreeBinding[] {
      return (db.prepare('SELECT folder_id, worktree_id, relative_path, position FROM session_worktrees WHERE conversation_id = ? ORDER BY position').all(conversationId) as unknown as
        Array<{ folder_id: string; worktree_id: string; relative_path: string; position: number }>).map(row => ({ folderId: row.folder_id, worktreeId: row.worktree_id, relativePath: row.relative_path, position: row.position }))
    },
    /** The session that owns a worktree, if any. */
    owner(worktreeId: string): string | undefined { return get(worktreeId)?.owner ?? undefined },

    checkout(conversationId: string): SessionCheckout | undefined {
      const row = db.prepare('SELECT * FROM session_checkouts WHERE conversation_id = ?').get(conversationId) as Record<string, unknown> | undefined
      return row && { branch: row.branch as string, baseRef: row.base_ref as string, baseCommit: row.base_commit as string | null, head: row.head as string | null, detached: !!row.detached,
        savedRef: row.saved_ref as string | null, pending: !!row.pending, paths: JSON.parse(row.paths as string) as string[], notice: row.notice as string | null }
    },
    saveCheckout(conversationId: string, change: Partial<Omit<SessionCheckout, 'baseRef' | 'baseCommit'>>): void {
      const current = api.checkout(conversationId)
      if (!current) throw new Error('La sesión no tiene un worktree registrado.')
      const next = { ...current, ...change }
      db.prepare('UPDATE session_checkouts SET branch = ?, head = ?, detached = ?, saved_ref = ?, pending = ?, paths = ?, notice = ? WHERE conversation_id = ?')
        .run(next.branch, next.head, next.detached ? 1 : 0, next.savedRef, next.pending ? 1 : 0, JSON.stringify(next.paths.slice(-20)), next.notice, conversationId)
    },
    /** The directory stops being assigned. `retained` names why no other session may take it. */
    free(worktreeId: string, retained: string | null): WorktreeRecord {
      // The reason first: an interruption never leaves a retained directory looking free.
      db.prepare('UPDATE worktrees SET retained = ? WHERE id = ?').run(retained, worktreeId)
      return api.setState(worktreeId, 'kept')
    },
    /** Holds a free directory for a session while its checkout is prepared: an interruption leaves it for that same session. */
    reserve(worktreeId: string, conversationId: string): void {
      db.prepare("UPDATE worktrees SET owner = ?, retained = NULL, generation = generation + 1 WHERE id = ? AND state <> 'removed'").run(conversationId, worktreeId)
    },
    /** Hands a prepared directory to a session: every folder of the session now points at it. */
    assign(conversationId: string, worktreeId: string, branch: string, base?: { baseRef: string; baseCommit: string }): void {
      transaction(db, () => {
        const worktree = get(worktreeId)
        if (!worktree || worktree.owner !== conversationId) throw new Error('El worktree no está reservado para esta sesión.')
        db.prepare('UPDATE session_worktrees SET worktree_id = ? WHERE conversation_id = ?').run(worktreeId, conversationId)
        db.prepare('UPDATE worktrees SET branch = ?, observed_branch = NULL, observed_at = NULL WHERE id = ?').run(branch, worktreeId)
        if (base) db.prepare('UPDATE worktrees SET base_ref = ?, base_commit = ? WHERE id = ?').run(base.baseRef, base.baseCommit, worktreeId)
        db.prepare("UPDATE worktrees SET state = 'active', detail = NULL, updated_at = ? WHERE id = ?").run(now(), worktreeId)
      })
    },
    /** Forgets the technical link of a deleted session with directories other sessions already took. Retained directories stay registered. */
    forget(conversationId: string): void {
      transaction(db, () => {
        db.prepare('DELETE FROM session_worktrees WHERE conversation_id = ?').run(conversationId)
        db.prepare('DELETE FROM worktree_intents WHERE conversation_id = ?').run(conversationId)
        // Kept while it is the only record of a saved commit or of a directory that stays out of circulation.
        db.prepare('DELETE FROM session_checkouts WHERE conversation_id = ? AND saved_ref IS NULL AND NOT EXISTS (SELECT 1 FROM worktrees WHERE owner = ? AND retained IS NOT NULL)').run(conversationId, conversationId)
      })
    },

    /**
     * The effective directory of each selected folder. Sessions without worktree links (every Local session) resolve to their own folders.
     * A linked worktree that is not active, or whose directory is gone, raises an explicit error: the session is never redirected to the
     * original repository. A directory found missing is recorded as `missing`; nothing on disk is ever changed here.
     */
    async resolve(conversationId: string, selected: ReadonlyArray<{ folderId: string; path: string }>): Promise<EffectiveDirectory[]> {
      const links = new Map(api.bindings(conversationId).map(binding => [binding.folderId, binding]))
      const result: EffectiveDirectory[] = []
      for (const folder of selected) {
        const link = links.get(folder.folderId)
        if (!link) { result.push({ folderId: folder.folderId, path: folder.path, effectivePath: folder.path }); continue }
        const worktree = get(link.worktreeId)
        if (!worktree) throw new WorktreeUnavailableError('missing', MESSAGES.missing)
        // E4.4.7: a directory released, or handed to another session since, is never used and never replaced by the original folder.
        if (worktree.state !== 'active') throw new WorktreeUnavailableError(worktree.state, MESSAGES[worktree.state])
        if (worktree.owner !== conversationId) throw new WorktreeUnavailableError('kept', MESSAGES.kept)
        const effectivePath = link.relativePath ? path.join(worktree.path, ...link.relativePath.split('/')) : worktree.path
        const relative = path.relative(worktree.path, effectivePath)
        if (relative.startsWith('..') || path.isAbsolute(relative)) throw new WorktreeUnavailableError('unsupported', 'La ruta del worktree no es válida.')
        const present = await stat(effectivePath).then(info => info.isDirectory(), () => false)
        if (!present) {
          if (worktree.state === 'active') api.setState(worktree.id, 'missing', 'No se encontró el directorio del worktree.')
          throw new WorktreeUnavailableError('missing', MESSAGES.missing)
        }
        result.push({ folderId: folder.folderId, path: folder.path, effectivePath, worktreeId: worktree.id })
      }
      return result
    },
  }
  return api
}
export type WorktreeLinks = ReturnType<typeof worktreeLinks>
