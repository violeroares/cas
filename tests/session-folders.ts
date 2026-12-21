import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../electron/database'
import { environmentRequest, validEnvironmentRequest } from '../electron/environment-ipc'
import { executionProtection } from '../electron/execution-protection'
import { localFolders } from '../electron/local-folders'
import { sessionFolders } from '../electron/session-folders'
import { sessionClosing } from '../electron/session-close'
import { workspaces } from '../electron/workspaces'

const id = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a'
const other = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b'
const temp = await mkdtemp(path.join(os.tmpdir(), 'cas-session-folders-'))
const profile = path.join(temp, 'profile'), home = path.join(temp, 'home'), bin = path.join(temp, 'bin')
await mkdir(profile); await mkdir(home); await mkdir(bin)
const db = openDatabase(profile)
try {
  const folders = localFolders(db)
  const spaces = workspaces(db, folders)
  let trashFails = false
  const trashed: string[] = []
  const make = () => sessionFolders(db, folders, { home: () => home, trash: async target => {
    if (trashFails) throw new Error('trash unavailable')
    await rename(target, path.join(bin, path.basename(target))); trashed.push(target)
  } })
  const service = make()
  const directory = path.join(home, '.cas', 'sessions', id)

  // First use creates the directory of the session, trusted, and the same one comes back, also after a restart.
  const first = await service.ensure(id)
  assert.equal(path.normalize(first.path).toLowerCase(), path.normalize(directory).toLowerCase())
  assert((await stat(directory)).isDirectory())
  assert.equal((await folders.inspect(first.folderId)).trust, 'granted')
  assert((await folders.trustedRoot(first.folderId))?.path)
  assert.equal((await service.ensure(id)).folderId, first.folderId)
  assert.equal((await make().ensure(id)).folderId, first.folderId)
  assert.equal((await Promise.all([service.ensure(other), service.ensure(other)])).map(item => item.folderId).filter((value, index, all) => all.indexOf(value) === index).length, 1)
  // It is a folder CAS made, not one the user chose: it is in none of the lists of folders.
  assert(!(await folders.registry()).some(item => item.folderId === first.folderId))
  assert(!(await folders.trustedFolders()).some(item => item.selection.folderId === first.folderId))
  assert(service.isSessionFolder(first.folderId))

  // A directory that is gone is an error: a new one is never created in its place.
  await rm(directory, { recursive: true })
  await assert.rejects(() => service.ensure(id), /ya no existe/)
  assert.deepEqual(await readdir(path.join(home, '.cas', 'sessions')), [other])
  // One that exists without a record is not adopted.
  const stray = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c'
  await mkdir(path.join(home, '.cas', 'sessions', stray))
  await assert.rejects(() => service.ensure(stray), /no creó/)

  // A link or junction in the way is refused.
  const linked = path.join(temp, 'linked-home'); await mkdir(linked)
  const elsewhere = path.join(temp, 'elsewhere'); await mkdir(elsewhere)
  await symlink(elsewhere, path.join(linked, '.cas'), 'junction')
  const refused = sessionFolders(db, folders, { home: () => linked, trash: async () => {} })
  await assert.rejects(() => refused.ensure('0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d'))
  assert.deepEqual(await readdir(elsewhere), [])

  // Deleting: what is inside is listed, and nothing moves without accepting that exact list.
  const second = await service.ensure(other)
  const otherDir = second.path
  assert.deepEqual(await service.preview(other), { files: [], total: 0, fingerprint: '' })
  await writeFile(path.join(otherDir, 'notas.txt'), 'hola')
  await mkdir(path.join(otherDir, 'src')); await writeFile(path.join(otherDir, 'src', 'a.ts'), 'x')
  const preview = await service.preview(other)
  assert.equal(preview.total, 2); assert.deepEqual(preview.files.map(file => file.path), ['notas.txt', 'src/a.ts'])
  const asked = await service.discard(other)
  assert(!asked.done && asked.preview.fingerprint === preview.fingerprint)
  assert((await stat(otherDir)).isDirectory())
  await writeFile(path.join(otherDir, 'nuevo.txt'), 'cambió')
  assert(!(await service.discard(other, preview.fingerprint)).done, 'A list that changed is shown again')
  // The Recycle Bin that cannot take it leaves everything as it was.
  trashFails = true
  const now = await service.preview(other)
  await assert.rejects(() => service.discard(other, now.fingerprint), /trash/)
  assert((await stat(otherDir)).isDirectory()); assert(service.find(other))
  trashFails = false
  assert.deepEqual(await service.discard(other, now.fingerprint), { done: true })
  assert.equal(trashed.length, 1)
  assert.equal(service.find(other), undefined)
  await assert.rejects(() => stat(otherDir))
  assert.equal((await folders.inspect(second.folderId)).trust, 'revoked')

  // Kept as an environment: the session can go, the directory stays.
  const keptId = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e'
  const kept = await service.ensure(keptId)
  await writeFile(path.join(kept.path, 'trabajo.txt'), 'importante')
  const saved = await environmentRequest({ action: 'save-session-environment', conversationId: keptId, name: 'Mi entorno' }, folders, undefined, spaces, undefined, service)
  assert('workspaceId' in saved && saved.workspaceId)
  assert.deepEqual(spaces.state().workspaces.find(item => item.name === 'Mi entorno')?.folderIds && Object.values(spaces.state().workspaces.find(item => item.name === 'Mi entorno')!.folderIds), [kept.folderId])
  assert.deepEqual(await service.preview(keptId), { files: [], total: 0, fingerprint: '' })
  assert.deepEqual(await service.discard(keptId), { done: true })
  assert((await stat(path.join(kept.path, 'trabajo.txt'))).isFile())
  assert.equal(trashed.length, 1)
  assert.equal((await folders.inspect(kept.folderId)).trust, 'granted')
  const noFolder = await environmentRequest({ action: 'save-session-environment', conversationId: '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f', name: 'Otro' }, folders, undefined, spaces, undefined, service)
  assert('error' in noFolder)
  assert(!validEnvironmentRequest({ action: 'save-session-environment', conversationId: 'x', name: 'Otro' }))
  assert(!validEnvironmentRequest({ action: 'save-session-environment', conversationId: id, name: '  ' }))
  assert(!validEnvironmentRequest({ action: 'save-session-environment', conversationId: id, name: 'Sin proyecto' }))
  assert(!validEnvironmentRequest({ action: 'save-session-environment', conversationId: id, name: 'ok', extra: 1 }))

  // Closing a session reuses the same flow as a worktree: list, accept, Recycle Bin.
  const third = '1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a'
  const thirdFolder = await service.ensure(third)
  await writeFile(path.join(thirdFolder.path, 'x.txt'), '1')
  const lifecycle = { preview: async () => ({ linked: false, files: [], total: 0, fingerprint: '' }), release: async () => ({ released: true as const }), retain: () => {} }
  const closing = sessionClosing({ lifecycle: lifecycle as never, links: () => undefined,
    code: () => ({ running: () => false, hold: async () => () => {}, unresolved: async () => false, forget: async () => {} }), closeProcesses: async () => {}, folder: () => service })
  const shown = await closing.preview(third)
  assert(shown.folder && shown.total === 1)
  assert.deepEqual(await closing.close(third, 'archive'), { done: true })
  assert((await stat(thirdFolder.path)).isDirectory(), 'Archiving keeps the files')
  const again = await closing.close(third, 'delete')
  assert(!again.done && again.preview.folder)
  assert.deepEqual(await closing.close(third, 'delete', shown.fingerprint), { done: true })
  await assert.rejects(() => stat(thirdFolder.path))

  // `.cas` is CAS's own; only the directory of a session (and what is in it) is where a session works.
  const protection = executionProtection(profile, undefined, path.join(home, '.cas'))
  const inside = (...parts: string[]) => path.join(home, '.cas', ...parts)
  assert(protection.protectedPath(inside()))
  assert(protection.protectedPath(inside('sessions')))
  assert(protection.protectedPath(inside('config.json')))
  assert(protection.protectedPath(inside('other', 'file')))
  assert(!protection.protectedPath(inside('sessions', id)))
  assert(!protection.protectedPath(inside('sessions', id, 'src', 'a.ts')))
  assert(protection.protectedPath(path.join(profile, 'cas.sqlite')))
  assert(!executionProtection(profile).protectedPath(inside('config.json')), 'Nothing else changes without the home of CAS')
} finally {
  db.close()
  await rm(temp, { recursive: true, force: true })
}
console.log('Carpetas de sesión: creación diferida, recuperación, Papelera, entorno guardado y protección de .cas OK')
