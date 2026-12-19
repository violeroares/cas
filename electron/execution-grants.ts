import { randomUUID } from 'node:crypto'

/**
 * Permisos 2.4: explicit grants for test and build runs. Internal logic only; no control creates one yet (the interface for them is 2.7).
 *
 * Pressing "Permitir" authorizes that one call and never creates a grant: nothing in the authorization flow calls `add`. A grant exists only when the user
 * asks for a wider scope explicitly, which in the future goes through `explicitGrant` from the one handler that receives that choice. A grant covers a
 * run whose signature (runner, script, arguments, directory) and fingerprint (scripts, configuration, lockfile, installed record, runner executable)
 * are exactly the authorized ones, in the same folder (same identity) and, for the session scope, the same session. Changing any of them, trusting the
 * folder again, revoking it, closing the session or invalidating the workspace ends the grant. A grant is never a statement that the code is safe:
 * tests and builds run arbitrary project code and the source under test is not part of the fingerprint.
 */
export type GrantScope = 'session' | 'folder'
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

export function executionGrants(now: () => number = Date.now) {
  const grants = new Map<string, ExecutionGrant>()
  const drop = (test: (grant: ExecutionGrant) => boolean) => { for (const [id, grant] of grants) if (test(grant)) grants.delete(id) }
  return {
    /** Stores an explicit grant. Anything that was not built by `explicitGrant` is refused. */
    add(request: ExplicitGrant): ExecutionGrant {
      if (!request || (request as { [explicit]?: unknown })[explicit] !== true) throw new Error('Las concesiones solo se crean por una elección explícita del usuario.')
      const { scope, sessionId, workspaceId, folderId, identity, signature, fingerprint } = request
      // The same run twice is one grant.
      for (const existing of grants.values()) if (existing.scope === scope && existing.sessionId === sessionId && existing.folderId === folderId && existing.signature === signature) grants.delete(existing.id)
      const grant: ExecutionGrant = Object.freeze({ id: randomUUID(), scope, ...(sessionId ? { sessionId } : {}), ...(workspaceId ? { workspaceId } : {}), folderId, identity, signature, fingerprint, createdAt: now() })
      grants.set(grant.id, grant)
      return grant
    },
    /** True only for an exact match. A grant whose folder changed identity is removed on sight. */
    matches(signature: string, fingerprint: string, context: GrantContext): boolean {
      drop(grant => grant.folderId === context.folder.folderId && grant.identity !== context.folder.identity)
      for (const grant of grants.values()) {
        if (grant.folderId !== context.folder.folderId || grant.identity !== context.folder.identity) continue
        if (grant.scope === 'session' && grant.sessionId !== context.sessionId) continue
        if (grant.signature === signature && grant.fingerprint === fingerprint) return true
      }
      return false
    },
    revoke(id: string) { return grants.delete(id) },
    /** The folder was revoked or its trust changed. */
    revokeFolder(folderId: string) { drop(grant => grant.folderId === folderId) },
    /** The session ended. */
    closeSession(sessionId: string) { drop(grant => grant.scope === 'session' && grant.sessionId === sessionId) },
    /** A workspace was invalidated: the grants of its sessions end, folder grants stay with their folders. */
    invalidateWorkspace(workspaceId: string) { drop(grant => grant.workspaceId === workspaceId) },
    clear() { grants.clear() },
    /** What is granted, without anything that could be replayed. */
    list(): Array<Pick<ExecutionGrant, 'id' | 'scope' | 'folderId' | 'signature' | 'createdAt'>> {
      return [...grants.values()].map(({ id, scope, folderId, signature, createdAt }) => ({ id, scope, folderId, signature, createdAt }))
    },
  }
}
export type ExecutionGrants = ReturnType<typeof executionGrants>
