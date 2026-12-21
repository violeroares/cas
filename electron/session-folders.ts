import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, realpath, rmdir } from 'node:fs/promises'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { PendingFile } from '../src/worktree-contract'
import type { localFolders } from './local-folders'

/** Where a Code session that starts without a folder works: `<home>/.cas/sessions/<one directory per session>`. */
export const CAS_HOME_NAME = '.cas'
const LISTED = 200
const COUNTED = 20_000

const same = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
export const sessionFoldersRoot = (home: string) => path.join(home, CAS_HOME_NAME)

/** Why the directory of a session cannot be trusted: nothing is deleted or unlinked unless the answer is `missing`. */
export type SessionFolderProblem = 'missing' | 'replaced' | 'outside' | 'unreadable'
export class SessionFolderError extends Error {
  constructor(readonly reason: SessionFolderProblem, message: string) { super(message) }
}

/** A directory that is really one: not a link, a junction or any other reparse point, and not reached through one. */
async function plainDirectory(target: string) {
  const info = await lstat(target)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('La ruta de la carpeta de sesiones no es una carpeta común.')
  if (!same(path.normalize(await realpath(target)), path.normalize(target))) throw new Error('La ruta de la carpeta de sesiones pasa por un enlace.')
}

export interface SessionFolder { folderId: string; path: string }
export interface SessionFolderPreview { files: PendingFile[]; total: number; fingerprint: string }

export function sessionFolders(db: DatabaseSync, folders: ReturnType<typeof localFolders>, options: { home: () => string; trash: (target: string) => Promise<void>; now?: () => number }) {
  const get = db.prepare('SELECT s.folder_id AS folderId, s.identity AS identity, f.path AS path FROM session_folders s JOIN local_folders f ON f.id = s.folder_id WHERE s.conversation_id = ?')
  const insert = db.prepare('INSERT INTO session_folders (conversation_id, folder_id, created_at, identity) VALUES (?, ?, ?, ?)')
  const remember = db.prepare('UPDATE session_folders SET identity = ? WHERE conversation_id = ? AND identity IS NULL')
  const drop = db.prepare('DELETE FROM session_folders WHERE conversation_id = ?')
  const pending = new Map<string, Promise<SessionFolder>>()
  const find = (conversationId: string): (SessionFolder & { identity: string | null }) | undefined => {
    const row = get.get(conversationId) as unknown as { folderId: string; identity: string | null; path: string } | undefined
    return row ? { folderId: row.folderId, path: row.path, identity: row.identity } : undefined
  }
  const sessionsRoot = () => path.join(sessionFoldersRoot(options.home()), 'sessions')
  const identityOf = (info: { dev: bigint; ino: bigint; birthtimeNs: bigint }) => `${info.dev}:${info.ino}:${info.birthtimeNs}`

  /**
   * Checks that the recorded directory is still the one CAS created: inside the sessions directory, a plain directory reached through no
   * link, with the identity it had when it was created. A session recorded before identities existed has its identity recorded the first time
   * it passes this check. Anything that cannot be told is an error, never a reason to go on.
   */
  async function verify(conversationId: string, known: SessionFolder & { identity: string | null }): Promise<void> {
    const resolved = path.resolve(known.path)
    const root = path.resolve(sessionsRoot())
    if (!same(path.dirname(resolved), root)) throw new SessionFolderError('outside', 'La carpeta de la sesión está fuera de la ubicación de CAS.')
    let info
    try { info = await lstat(resolved, { bigint: true }) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new SessionFolderError('missing', 'La carpeta de trabajo de esta sesión ya no existe. Se conserva el historial; CAS no creó otra para no mezclar archivos.')
      throw new SessionFolderError('unreadable', 'No se pudo comprobar la carpeta de trabajo de esta sesión. No se modificó nada.')
    }
    if (!info.isDirectory() || info.isSymbolicLink()) throw new SessionFolderError('replaced', 'La carpeta de trabajo de esta sesión fue reemplazada por otro elemento. CAS no la usa ni la elimina.')
    try { for (const level of [path.dirname(root), root, resolved]) await plainDirectory(level) } catch {
      throw new SessionFolderError('replaced', 'La carpeta de trabajo de esta sesión pasa por un enlace o fue reemplazada. CAS no la usa ni la elimina.')
    }
    const identity = identityOf(info)
    if (known.identity && known.identity !== identity) throw new SessionFolderError('replaced', 'La carpeta de trabajo de esta sesión no es la que CAS creó. CAS no la usa ni la elimina.')
    if (!known.identity) remember.run(identity, conversationId)
  }

  async function create(conversationId: string): Promise<SessionFolder> {
    const root = sessionFoldersRoot(options.home())
    const sessions = path.join(root, 'sessions')
    const directory = path.join(sessions, conversationId)
    for (const level of [root, sessions]) {
      await mkdir(level).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error })
      await plainDirectory(level)
    }
    // Never adopts a directory that exists without a record: it may be anything.
    await mkdir(directory).catch(error => { throw (error as NodeJS.ErrnoException).code === 'EEXIST' ? new Error('Ya existe una carpeta con el nombre de esta sesión que CAS no creó.') : error })
    try {
      await plainDirectory(directory)
      const identity = identityOf(await lstat(directory, { bigint: true }))
      const reply = await folders.select(async () => directory, async () => true)
      if (!('folder' in reply)) throw new Error('error' in reply ? reply.error : 'No se pudo preparar la carpeta de la sesión.')
      const folderId = reply.folder.selection.folderId!
      // Trusted, but not a folder the user chose: it stays out of the lists of folders.
      folders.remove(folderId)
      insert.run(conversationId, folderId, (options.now ?? Date.now)(), identity)
      return { folderId, path: reply.folder.path }
    } catch (error) {
      await rmdir(directory).catch(() => {})
      throw error
    }
  }

  /** What deleting the session would send to the Recycle Bin. Unreadable content is an error: it is never counted as empty. */
  async function preview(conversationId: string): Promise<SessionFolderPreview> {
    const known = find(conversationId)
    const empty = { files: [], total: 0, fingerprint: '' }
    if (!known) return empty
    try { await verify(conversationId, known) } catch (error) {
      if (error instanceof SessionFolderError && error.reason === 'missing') return empty
      throw error
    }
    const files: PendingFile[] = []
    const hash = createHash('sha256')
    let total = 0
    const walk = async (directory: string, prefix: string): Promise<void> => {
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => { throw new SessionFolderError('unreadable', 'No se pudo leer el contenido de la carpeta de la sesión. No se eliminó nada.') })
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (total >= COUNTED) return
        const relative = prefix ? prefix + '/' + entry.name : entry.name
        const full = path.join(directory, entry.name)
        if (entry.isDirectory() && !entry.isSymbolicLink()) { await walk(full, relative); continue }
        const info = await lstat(full).catch(() => { throw new SessionFolderError('unreadable', 'No se pudo leer un archivo de la carpeta de la sesión. No se eliminó nada.') })
        total++
        hash.update(relative + '\0' + info.size + '\0' + info.mtimeMs + '\n')
        if (files.length < LISTED) files.push({ path: relative, status: 'new' })
      }
    }
    await walk(path.resolve(known.path), '')
    return { files, total, fingerprint: total ? hash.digest('hex') : '' }
  }

  return {
    find,
    isSessionFolder: (folderId: string) => !!db.prepare('SELECT 1 FROM session_folders WHERE folder_id = ?').get(folderId),
    /** The directory of a session, created the first time it is needed and the same one after that. A missing or replaced one is an error, never a new one. */
    async ensure(conversationId: string): Promise<SessionFolder> {
      const running = pending.get(conversationId)
      if (running) return running
      const work = (async () => {
        const known = find(conversationId)
        if (known) { await verify(conversationId, known); return { folderId: known.folderId, path: known.path } }
        return create(conversationId)
      })().finally(() => pending.delete(conversationId))
      pending.set(conversationId, work)
      return work
    },
    preview,
    /**
     * Deleting a session: its directory goes to the Recycle Bin once the user has accepted the list that was shown. Nothing is deleted for good,
     * and nothing is deleted or unlinked when the directory cannot be verified: the session stays.
     */
    async discard(conversationId: string, consent?: string): Promise<{ done: true } | { done: false; preview: SessionFolderPreview }> {
      const known = find(conversationId)
      if (!known) return { done: true }
      let gone = false
      try { await verify(conversationId, known) } catch (error) {
        if (error instanceof SessionFolderError && error.reason === 'missing') gone = true
        else throw error
      }
      if (!gone) {
        const listed = await preview(conversationId)
        if (listed.total && consent !== listed.fingerprint) return { done: false, preview: listed }
        // Checked again right before it is moved: the identity must still be the one that was recorded.
        await verify(conversationId, find(conversationId) ?? known)
        await options.trash(path.resolve(known.path))
        const stays = await lstat(known.path).then(() => true, error => (error as NodeJS.ErrnoException).code !== 'ENOENT')
        if (stays) throw new SessionFolderError('unreadable', 'La carpeta de la sesión no se pudo enviar a la Papelera. No se eliminó nada.')
      }
      folders.revoke(known.folderId)
      drop.run(conversationId)
      return { done: true }
    },
  }
}
export type SessionFolders = ReturnType<typeof sessionFolders>
