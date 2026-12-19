import { lstat, readFile } from 'node:fs/promises'
import path from 'node:path'
import { identifyFolderForMigration } from './folder-identity'
import { normal, same } from './worktree-service'
import { WorktreeUnavailableError, type WorktreeLinks, type WorktreeRecord } from './worktree-links'
import type { WorkspaceFolderScope } from './workspaces'
import { namesGitMetadata, type GitMetadataGuard } from './git-metadata'

/**
 * E4.4.3: the single place where the effective working directory of a session is decided.
 *
 * A session without worktree links (every Local session) gets exactly the scopes it was bound to. A session linked to a CAS worktree gets, for each
 * linked folder, a scope whose root is the equivalent directory inside the worktree: the same folder id and trust revision (so trust, revocation and
 * cancellation keep working and no permission is widened), the worktree directory's own identity, and a `verify()` that also re-checks the worktree.
 * Anything unusable fails closed with `WorktreeUnavailableError`; nothing here ever falls back to the original repository.
 *
 * Files, PowerShell, Git, Activity and the watcher all start from these scopes. A worktree is not a sandbox: PowerShell runs with the user's
 * permissions and can leave it, and additional folders of the session that are not in the repository stay shared with the original (Local) behaviour.
 */
const MESSAGE_TAIL = ' No se usará la carpeta original en su lugar.'
const fail = (message: string) => new WorktreeUnavailableError('unsupported', message + MESSAGE_TAIL)

/**
 * The `.git` file of a worktree must be the pointer CAS's own `git worktree add` produced: a plain file naming an administrative directory that is a direct
 * child of the registered repository's `worktrees/`, which in turn points back to this worktree's `.git` and to that same common directory.
 * Checked when the scope is built and again before every file operation, so a pointer changed before or during a run is refused.
 */
export async function assertWorktreePointer(record: Pick<WorktreeRecord, 'path' | 'repoKey'>): Promise<void> {
  const pointer = path.join(record.path, '.git')
  try {
    const info = await lstat(pointer)
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 4096) throw new Error('not a plain file')
    const named = /^gitdir: (.+?)\s*$/.exec(await readFile(pointer, 'utf8'))?.[1]
    if (!named || !path.isAbsolute(named)) throw new Error('no absolute gitdir')
    const admin = path.resolve(named)
    if (!same(path.dirname(admin), path.join(record.repoKey, 'worktrees'))) throw new Error('administrative directory outside the registered repository')
    const back = (await readFile(path.join(admin, 'gitdir'), 'utf8')).trim()
    if (!path.isAbsolute(back) || !same(path.resolve(back), pointer)) throw new Error('administrative directory points elsewhere')
    const common = (await readFile(path.join(admin, 'commondir'), 'utf8')).trim()
    if (!same(path.resolve(admin, common), record.repoKey)) throw new Error('different common directory')
  } catch (error) {
    if (error instanceof WorktreeUnavailableError) throw error
    throw fail('El puntero .git del worktree no corresponde al worktree registrado por CAS ni a su repositorio.')
  }
}

export interface FileShield {
  /** True for paths CAS reserves: anything inside `.cas/worktrees` that is not one of this session's own worktrees. */
  blocked(target: string): boolean
  /** True for entries no file tool may modify: the `.git` pointer of this session's worktrees. */
  protectedForWrite(target: string): boolean
}

const components = (value: string) => normal(path.resolve(value)).split(/[\\/]+/).filter(Boolean)
/**
 * Canonical, case-insensitive on Windows and separator-agnostic. Works on the absolute path, so it does not depend on which folder the session selected:
 * a session rooted at the repository, at `.cas`, or (through a junction) inside `.cas/worktrees` is blocked everywhere except in its own worktrees.
 */
export function fileShield(worktreeRoots: readonly string[] = [], metadata?: GitMetadataGuard): FileShield {
  const own = worktreeRoots.map(components)
  const pointers = worktreeRoots.map(root => normal(path.join(root, '.git')))
  return {
    blocked(target) {
      const parts = components(target)
      for (let i = 0; i < parts.length - 1; i++) {
        if (parts[i] !== '.cas' || parts[i + 1] !== 'worktrees') continue
        const mine = own.some(root => root.length === i + 3 && parts.length >= i + 3 && root.every((part, k) => part === parts[k]))
        if (!mine) return true
      }
      return false
    },
    // Git metadata (E: permisos 2.1) is reserved for the file tools in every session, Local or Worktree: the `.git` name rule always, the registered paths when known.
    protectedForWrite: target => pointers.includes(normal(path.resolve(target))) || (metadata ? metadata.covers(target) : namesGitMetadata(target)),
  }
}

export async function effectiveScopes(conversationId: string, bound: readonly WorkspaceFolderScope[], links: WorktreeLinks | undefined, metadata?: (roots: readonly string[]) => Promise<GitMetadataGuard>): Promise<{ scopes: readonly WorkspaceFolderScope[]; shield: FileShield }> {
  const shieldFor = async (scopes: readonly WorkspaceFolderScope[], worktreeRoots: readonly string[]) => fileShield(worktreeRoots, metadata ? await metadata(scopes.map(scope => scope.root.path)) : undefined)
  if (!links) return { scopes: bound, shield: await shieldFor(bound, []) }
  const bindings = links.bindings(conversationId)
  if (!bindings.length) return { scopes: bound, shield: await shieldFor(bound, []) }
  const selected = new Set(bound.map(scope => scope.root.folderId))
  if (bindings.some(binding => !selected.has(binding.folderId))) throw fail('Las carpetas de esta sesión ya no coinciden con las de su worktree.')
  const resolved = await links.resolve(conversationId, bound.map(scope => ({ folderId: scope.root.folderId, path: scope.root.path })))
  const roots: string[] = []
  const scopes = await Promise.all(bound.map(async (original, index) => {
    const entry = resolved[index]
    if (!entry?.worktreeId || entry.folderId !== original.root.folderId) {
      if (entry && entry.folderId === original.root.folderId && !entry.worktreeId) return original
      throw fail('La resolución del worktree no coincide con la selección de la sesión.')
    }
    const record = links.get(entry.worktreeId)
    if (!record || record.state !== 'active') throw fail('El worktree de esta sesión ya no está activo.')
    await assertWorktreePointer(record)
    let identified
    try { identified = identifyFolderForMigration(entry.effectivePath) } catch { throw fail('No se pudo identificar el directorio del worktree.') }
    if (!same(identified.path, entry.effectivePath)) throw fail('El directorio del worktree no es una ruta real.')
    roots.push(record.path)
    const root = Object.freeze({ folderId: original.root.folderId, path: identified.path, identity: identified.identity, revision: original.root.revision })
    return Object.freeze({
      ...(original.workspaceId ? { workspaceId: original.workspaceId } : {}),
      root,
      async verify() {
        await original.verify() // The user's trust in the original folder, its revision and its workspace link.
        const current = links.get(record.id)
        if (!current || current.state !== 'active') throw fail('El worktree de esta sesión ya no está activo.')
        // E4.4.7: tools built for an earlier assignment of the directory stop working, even if it went back to the same session.
        if (current.owner !== conversationId || current.generation !== record.generation) throw fail('El worktree fue reasignado.')
        await assertWorktreePointer(current)
        let again
        try { again = identifyFolderForMigration(root.path) } catch { throw fail('El directorio del worktree dejó de estar disponible.') }
        if (again.identity !== root.identity || !same(again.path, root.path)) throw fail('El directorio del worktree cambió.')
      },
    }) satisfies WorkspaceFolderScope
  }))
  return { scopes: Object.freeze(scopes), shield: await shieldFor(scopes, roots) }
}
