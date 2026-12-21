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

/** A directory that is really one: not a link, a junction or any other reparse point. */
async function plainDirectory(target: string) {
  const info = await lstat(target)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('La ruta de la carpeta de sesiones no es una carpeta común.')
  if (!same(path.normalize(await realpath(target)), path.normalize(target))) throw new Error('La ruta de la carpeta de sesiones pasa por un enlace.')
}

export interface SessionFolder { folderId: string; path: string; kept: boolean }
export interface SessionFolderPreview { files: PendingFile[]; total: number; fingerprint: string }

export function sessionFolders(db: DatabaseSync, folders: ReturnType<typeof localFolders>, options: { home: () => string; trash: (target: string) => Promise<void>; now?: () => number }) {
  const get = db.prepare('SELECT s.folder_id AS folderId, s.kept AS kept, f.path AS path FROM session_folders s JOIN local_folders f ON f.id = s.folder_id WHERE s.conversation_id = ?')
  const insert = db.prepare('INSERT INTO session_folders (conversation_id, folder_id, created_at) VALUES (?, ?, ?)')
  const keepRow = db.prepare('UPDATE session_folders SET kept = 1 WHERE conversation_id = ?')
  const drop = db.prepare('DELETE FROM session_folders WHERE conversation_id = ?')
  const pending = new Map<string, Promise<SessionFolder>>()
  const find = (conversationId: string): SessionFolder | undefined => {
    const row = get.get(conversationId) as unknown as { folderId: string; kept: number; path: string } | undefined
    return row ? { folderId: row.folderId, path: row.path, kept: row.kept === 1 } : undefined
  }
  const sessionsRoot = () => path.join(sessionFoldersRoot(options.home()), 'sessions')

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
      const reply = await folders.select(async () => directory, async () => true)
      if (!('folder' in reply)) throw new Error('error' in reply ? reply.error : 'No se pudo preparar la carpeta de la sesión.')
      const folderId = reply.folder.selection.folderId!
      // Trusted, but not a folder the user chose: it stays out of the lists of folders.
      folders.remove(folderId)
      insert.run(conversationId, folderId, (options.now ?? Date.now)())
      return { folderId, path: reply.folder.path, kept: false }
    } catch (error) {
      await rmdir(directory).catch(() => {})
      throw error
    }
  }

  return {
    find,
    isSessionFolder: (folderId: string) => !!db.prepare('SELECT 1 FROM session_folders WHERE folder_id = ?').get(folderId),
    /** The directory of a session, created the first time it is needed and the same one after that. A missing one is an error, never a new one. */
    async ensure(conversationId: string): Promise<SessionFolder> {
      const running = pending.get(conversationId)
      if (running) return running
      const work = (async () => {
        const known = find(conversationId)
        if (known) {
          await lstat(known.path).then(info => { if (!info.isDirectory()) throw new Error('missing') }).catch(() => { throw new Error('La carpeta de trabajo de esta sesión ya no existe. Se conserva el historial; CAS no creó otra para no mezclar archivos.') })
          return known
        }
        return create(conversationId)
      })().finally(() => pending.delete(conversationId))
      pending.set(conversationId, work)
      return work
    },
    /** From now on deleting the session leaves its directory in place. */
    keep(conversationId: string): boolean { return !!keepRow.run(conversationId).changes },
    /** What deleting the session would send to the Recycle Bin: nothing when there is no directory or the user kept it. */
    async preview(conversationId: string): Promise<SessionFolderPreview> {
      const known = find(conversationId)
      const empty = { files: [], total: 0, fingerprint: '' }
      if (!known || known.kept) return empty
      const files: PendingFile[] = []
      const hash = createHash('sha256')
      let total = 0
      const walk = async (directory: string, prefix: string): Promise<void> => {
        const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
          if (total >= COUNTED) return
          const relative = prefix ? prefix + '/' + entry.name : entry.name
          const full = path.join(directory, entry.name)
          if (entry.isDirectory() && !entry.isSymbolicLink()) { await walk(full, relative); continue }
          const info = await lstat(full).catch(() => undefined)
          total++
          hash.update(relative + '\0' + (info?.size ?? 0) + '\0' + (info?.mtimeMs ?? 0) + '\n')
          if (files.length < LISTED) files.push({ path: relative, status: 'new' })
        }
      }
      await walk(known.path, '')
      return { files, total, fingerprint: total ? hash.digest('hex') : '' }
    },
    /**
     * Deleting a session: its directory goes to the Recycle Bin once the user has accepted the list that was shown. Nothing is deleted for good:
     * if the Recycle Bin cannot take it, the session stays.
     */
    async discard(conversationId: string, consent?: string): Promise<{ done: true } | { done: false; preview: SessionFolderPreview }> {
      const known = find(conversationId)
      if (!known) return { done: true }
      if (!known.kept) {
        const preview = await this.preview(conversationId)
        if (preview.total && consent !== preview.fingerprint) return { done: false, preview }
        if (await lstat(known.path).then(() => true, () => false)) {
          const resolved = path.resolve(known.path)
          if (path.dirname(resolved).toLowerCase() !== path.resolve(sessionsRoot()).toLowerCase()) throw new Error('La carpeta de la sesión está fuera de la ubicación de CAS.')
          await options.trash(resolved)
        }
        folders.revoke(known.folderId)
      }
      drop.run(conversationId)
      return { done: true }
    },
  }
}
export type SessionFolders = ReturnType<typeof sessionFolders>
