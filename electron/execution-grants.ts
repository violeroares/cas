import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

/**
 * Permisos 2.4 and 2.7: explicit grants. `session` and `folder` grants (test and build runs) live in memory and no control creates them. `project` grants are the
 * "Permitir siempre" of a command card: one exact command in one working directory of one folder, saved in SQLite until it is revoked.
 *
 * Pressing "Permitir" authorizes that one call and never creates a grant: nothing in the authorization flow calls `add`. A grant exists only when the user
 * asks for a wider scope explicitly, which in the future goes through `explicitGrant` from the one handler that receives that choice. A grant covers a
 * run whose signature (runner, script, arguments, directory) and fingerprint (scripts, configuration, lockfile, installed record, runner executable)
 * are exactly the authorized ones, in the same folder (same identity) and, for the session scope, the same session. Changing any of them, trusting the
 * folder again, revoking it, closing the session or invalidating the workspace ends the grant. A grant is never a statement that the code is safe:
 * tests and builds run arbitrary project code and the source under test is not part of the fingerprint.
 *
 * A grant never lifts a block: reserved data, Plan and the integrity checks of Git are decided before it is looked at.
 */
export type GrantScope = 'session' | 'folder' | 'project'
export interface ExecutionGrant {
  readonly id: string
  readonly scope: GrantScope
  readonly sessionId?: string
  readonly workspaceId?: string
  readonly folderId: string
  readonly identity: string
  readonly signature: string
  readonly fingerprint: string
  readonly createdAt: number
  /** Project grants: the command as the user saw it, for consulting and revoking. */
  readonly command?: string
  /** Project grants: where it runs (also part of the signature). Unknown for grants saved before 2.8. */
  readonly cwd?: string
}

const explicit = Symbol('explicit-user-grant')
export interface ExplicitGrant {
  readonly [explicit]: true
  readonly scope: GrantScope
  readonly sessionId?: string
  readonly workspaceId?: string
  readonly folderId: string
  readonly identity: string
  readonly signature: string
  readonly fingerprint: string
  readonly command?: string
  readonly cwd?: string
}

/** The only way to build the input of `add`. Call it from the handler that receives the user's explicit choice of a wider scope, and nowhere else. */
export function explicitGrant(input: Omit<ExplicitGrant, typeof explicit>): ExplicitGrant {
  if (input.scope === 'session' && !input.sessionId) throw new Error('Una concesión de sesión necesita la sesión.')
  if (!input.folderId || !input.identity || !input.signature || !/^[0-9a-f]{64}$/.test(input.fingerprint)) throw new Error('Concesión incompleta.')
  return Object.freeze({ ...input, [explicit]: true as const })
}

export interface GrantContext {
  sessionId: string
  /** The folder the run belongs to, with the identity it has now. */
  folder: { folderId: string; identity: string }
}

export interface GrantStore { all(): ExecutionGrant[]; put(grant: ExecutionGrant): void; remove(id: string): void }

/** Project grants in CAS's database. */
export function sqliteGrantStore(db: DatabaseSync): GrantStore {
  return {
    all: () => db.prepare('SELECT id, folder_id AS folderId, identity, signature, fingerprint, command, cwd, created_at AS createdAt FROM command_permissions ORDER BY created_at, id').all()
      .map(({ cwd, ...row }) => Object.freeze({ ...row, ...(cwd ? { cwd } : {}), scope: 'project' as const }) as unknown as ExecutionGrant),
    put(grant) {
      db.prepare('DELETE FROM command_permissions WHERE folder_id = ? AND identity = ? AND signature = ?').run(grant.folderId, grant.identity, grant.signature)
      db.prepare('INSERT INTO command_permissions (id, folder_id, identity, signature, fingerprint, command, created_at, cwd) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(grant.id, grant.folderId, grant.identity, grant.signature, grant.fingerprint, grant.command ?? '', grant.createdAt, grant.cwd ?? null)
    },
    remove(id) { db.prepare('DELETE FROM command_permissions WHERE id = ?').run(id) },
  }
}

export function executionGrants(now: () => number = Date.now, persistent?: () => GrantStore | undefined) {
  const grants = new Map<string, ExecutionGrant>()
  // The database opens after the service exists: saved permissions are read on first use.
  let store: GrantStore | undefined
  const load = () => {
    if (store) return
    store = persistent?.()
    for (const grant of store?.all() ?? []) grants.set(grant.id, grant)
  }
  const remove = (grant: ExecutionGrant) => { if (grant.scope === 'project') store?.remove(grant.id); grants.delete(grant.id) }
  const drop = (test: (grant: ExecutionGrant) => boolean) => { load(); for (const grant of [...grants.values()]) if (test(grant)) remove(grant) }
  return {
    /** Stores an explicit grant. Anything that was not built by `explicitGrant` is refused. */
    add(request: ExplicitGrant): ExecutionGrant {
      if (!request || (request as { [explicit]?: unknown })[explicit] !== true) throw new Error('Las concesiones solo se crean por una elección explícita del usuario.')
      const { scope, sessionId, workspaceId, folderId, identity, signature, fingerprint, command, cwd } = request
      // The same run twice is one grant.
      drop(existing => existing.scope === scope && existing.sessionId === sessionId && existing.folderId === folderId && existing.signature === signature && (scope !== 'project' || existing.identity === identity))
      const grant: ExecutionGrant = Object.freeze({ id: randomUUID(), scope, ...(sessionId ? { sessionId } : {}), ...(workspaceId ? { workspaceId } : {}), folderId, identity, signature, fingerprint, createdAt: now(), ...(command ? { command } : {}), ...(cwd ? { cwd } : {}) })
      if (scope === 'project') store?.put(grant)
      grants.set(grant.id, grant)
      return grant
    },
    /** True only for an exact match. A grant whose folder changed identity is removed on sight. */
    matches(signature: string, fingerprint: string, context: GrantContext): boolean {
      // Project grants of another directory of the same folder (a worktree) just do not match; they end when the folder is revoked or the user revokes them.
      drop(grant => grant.scope !== 'project' && grant.folderId === context.folder.folderId && grant.identity !== context.folder.identity)
      for (const grant of grants.values()) {
        if (grant.folderId !== context.folder.folderId || grant.identity !== context.folder.identity) continue
        if (grant.scope === 'session' && grant.sessionId !== context.sessionId) continue
        if (grant.signature === signature && grant.fingerprint === fingerprint) return true
      }
      return false
    },
    revoke(id: string) { load(); const grant = grants.get(id); if (grant) remove(grant); return !!grant },
    /** E4.4.7: a worktree was released: what was saved for commands run inside it does not pass to whoever takes the directory next. */
    revokeWithin(directory: string) { drop(grant => { const relative = grant.cwd === undefined ? '..' : path.relative(directory, grant.cwd); return !relative.startsWith('..') && !path.isAbsolute(relative) }) },
    /** The folder was revoked or its trust changed. */
    revokeFolder(folderId: string) { drop(grant => grant.folderId === folderId) },
    /** The session ended. */
    closeSession(sessionId: string) { drop(grant => grant.scope === 'session' && grant.sessionId === sessionId) },
    /** A workspace was invalidated: the grants of its sessions end, folder grants stay with their folders. */
    invalidateWorkspace(workspaceId: string) { drop(grant => grant.workspaceId === workspaceId) },
    clear() { grants.clear() },
    /** What is granted, without anything that could be replayed. */
    list(): Array<Pick<ExecutionGrant, 'id' | 'scope' | 'folderId' | 'signature' | 'createdAt' | 'command' | 'cwd'>> {
      load()
      return [...grants.values()].map(({ id, scope, folderId, signature, createdAt, command, cwd }) => ({ id, scope, folderId, signature, createdAt, ...(command ? { command } : {}), ...(cwd ? { cwd } : {}) }))
    },
  }
}
export type ExecutionGrants = ReturnType<typeof executionGrants>
