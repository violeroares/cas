import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createEditTool, createFindTool, createLsTool, createWriteTool } from '@earendil-works/pi-coding-agent'
import { openDatabase } from '../electron/database'
import { environmentRequest, validEnvironmentRequest } from '../electron/environment-ipc'
import { localFolders } from '../electron/local-folders'
import { restrictedFileOperations, scopedPathComponents } from '../electron/restricted-file-tools'
import { workspaces } from '../electron/workspaces'
import { LOCAL_ENVIRONMENT_ID } from '../src/environment-contract'

const temp = path.resolve(os.tmpdir())
const profile = await mkdtemp(path.join(temp, 'cas-restricted-files-test-'))
const db = openDatabase(profile)
const linkType = process.platform === 'win32' && !process.argv.includes('--directory-symlinks') ? 'junction' : 'dir'
if (process.platform === 'win32' && linkType === 'dir') console.warn('E3.4: verificación adicional con enlaces simbólicos de directorio; la ejecución normal exige junctions.')
try {
  const root = path.join(profile, 'allowed'), outside = path.join(profile, 'outside'), other = path.join(profile, 'other')
  await Promise.all([mkdir(root), mkdir(outside), mkdir(other)])
  await writeFile(path.join(root, 'inside.txt'), 'inside fixture')
  await writeFile(path.join(outside, 'secret.txt'), 'outside fixture')
  const junction = path.join(root, 'escape')
  await symlink(outside, junction, linkType)
  const folders = localFolders(db)
  const spaces = workspaces(db, folders)
  const accepted = await folders.select(async () => root, async () => true)
  const acceptedOther = await folders.select(async () => other, async () => true)
  assert('folder' in accepted && 'folder' in acceptedOther)
  const folderId = accepted.folder.selection.folderId, otherId = acceptedOther.folder.selection.folderId
  const workspaceId = await spaces.save({ name: 'Permitido', folders: [{ folderId }] })
  const otherWorkspace = await spaces.save({ name: 'Otro', folders: [{ folderId: otherId }] })
  const sharedWorkspace = await spaces.save({ name: 'Compartido', folders: [{ folderId }] })
  const execution = { environmentId: LOCAL_ENVIRONMENT_ID, workspaceId, folderId }
  const scope = await spaces.bindFolderScope(execution)
  const shared = await spaces.bindFolderScope({ ...execution, workspaceId: sharedWorkspace })
  assert.equal(scope.root.path, accepted.folder.path)
  assert.equal(scope.root.folderId, folderId)
  await scope.verify()
  await shared.verify()
  await assert.rejects(spaces.bindFolderScope({ ...execution, environmentId: otherId }), /fuera del alcance/)
  await assert.rejects(spaces.bindFolderScope({ environmentId: LOCAL_ENVIRONMENT_ID, folderId }), /fuera del alcance/)
  await assert.rejects(spaces.bindFolderScope({ ...execution, workspaceId: otherWorkspace }), /fuera del alcance/)
  await assert.rejects(spaces.bindFolderScope({ ...execution, folderId: otherId }), /fuera del alcance/)

  // A legitimate lexical path and valid trust are prerequisites only; they confer no operations.
  assert.deepEqual(scopedPathComponents(scope.root.path, 'inside.txt'), ['inside.txt'])
  assert.deepEqual(scopedPathComponents(scope.root.path, path.join(scope.root.path, 'inside.txt')), ['inside.txt'])
  assert.deepEqual(scopedPathComponents(scope.root.path, '.'), [])
  assert.deepEqual(scopedPathComponents(scope.root.path, 'escape/secret.txt'), ['escape', 'secret.txt'])
  for (const invalid of ['../outside/secret.txt', 'sub/../../secret.txt', path.join(outside, 'secret.txt'), scope.root.path + '-other/file', 'a\0b']) {
    assert.throws(() => scopedPathComponents(scope.root.path, invalid))
  }
  if (process.platform === 'win32') {
    for (const invalid of ['C:relative.txt', '\\root-relative.txt', '\\\\server\\share\\file', '\\\\?\\C:\\file', '\\\\.\\NUL', 'inside.txt:stream', 'NUL.txt', 'CONIN$', 'CON .txt', 'COM1.log', 'foo. ', 'foo\\..\\secret.txt']) {
      assert.throws(() => scopedPathComponents(scope.root.path, invalid), invalid)
    }
  }

  const ops = restrictedFileOperations(scope)
  const disabled = /aislamiento de rutas todavía no verificado/
  await assert.rejects(ops.read.access(path.join(scope.root.path, 'inside.txt')), disabled)
  await assert.rejects(ops.read.readFile(path.join(scope.root.path, 'escape', 'secret.txt')), disabled)
  await assert.rejects(ops.read.detectImageMimeType!(path.join(scope.root.path, 'inside.txt')), disabled)
  await assert.rejects(ops.read.readFile(path.join(outside, 'secret.txt')), /fuera de la carpeta/)
  // Reuse Pi's real native tool calls with injected operations; no fallback to local fs, fd or shell.
  // Never call createReadTool here: its native resolver probes the path before its injected operation.
  const ls = createLsTool(scope.root.path, { operations: ops.ls })
  const edit = createEditTool(scope.root.path, { operations: ops.edit })
  const write = createWriteTool(scope.root.path, { operations: ops.write })
  const find = createFindTool(scope.root.path, { operations: ops.find })
  await assert.rejects(ls.execute('ls', { path: '.' }), disabled)
  await assert.rejects(ls.execute('ls-link', { path: 'escape' }), disabled)
  await assert.rejects(write.execute('write', { path: 'new.txt', content: 'forbidden' }), disabled)
  await assert.rejects(write.execute('write-link', { path: 'escape/secret.txt', content: 'forbidden' }), disabled)
  await assert.rejects(edit.execute('edit', { path: 'inside.txt', edits: [{ oldText: 'inside fixture', newText: 'modified' }] }), disabled)
  await assert.rejects(find.execute('find', { pattern: '*', path: 'escape' }), disabled)
  await assert.rejects(Promise.resolve(ops.find.glob('*', path.join(scope.root.path, 'escape'), { ignore: [], limit: 1 })), disabled)
  assert.equal(await readFile(path.join(root, 'inside.txt'), 'utf8'), 'inside fixture')
  assert.equal(await readFile(path.join(outside, 'secret.txt'), 'utf8'), 'outside fixture')
  await assert.rejects(stat(path.join(root, 'new.txt')), { code: 'ENOENT' })

  const inspected = await environmentRequest({ action: 'inspect', execution }, folders, undefined, spaces)
  assert('inspection' in inspected)
  assert.equal(inspected.inspection.folder?.trust, 'granted')
  assert.deepEqual(inspected.inspection.folder?.authorizedCapabilities, [])
  assert.deepEqual(inspected.inspection.effectiveCapabilities['filesystem.read'], { status: 'unavailable', reason: 'not-verified' })
  assert.deepEqual(inspected.inspection.effectiveCapabilities['filesystem.write'], { status: 'unavailable', reason: 'not-verified' })
  assert(!validEnvironmentRequest({ action: 'read-file', execution, path: 'inside.txt' }))
  assert(!validEnvironmentRequest({ action: 'inspect', execution: { ...execution, grant: true } }))

  // Rename and branch preferences preserve identity. Removing and restoring a link cannot revive an old scope.
  await spaces.save({ name: 'Renombrado', folders: [{ folderId, branch: 'main' }] }, workspaceId)
  await scope.verify()
  await spaces.save({ name: 'Renombrado', folders: [] }, workspaceId)
  await assert.rejects(scope.verify(), /vínculo/)
  await spaces.save({ name: 'Renombrado', folders: [{ folderId }] }, workspaceId)
  await assert.rejects(scope.verify(), /vínculo/)
  const current = await spaces.bindFolderScope(execution)
  await current.verify()

  // Global revocation invalidates scopes in every linked workspace, including after explicit reauthorization.
  const verificationInFlight = assert.rejects(current.verify(), /confianza/)
  assert(folders.revoke(folderId))
  await verificationInFlight
  await assert.rejects(current.verify(), /confianza/)
  await assert.rejects(shared.verify(), /confianza/)
  await assert.rejects(restrictedFileOperations(current).read.access(path.join(current.root.path, 'inside.txt')), /confianza/)
  const restored = await folders.reauthorize(folderId, async () => true)
  assert('folder' in restored)
  await assert.rejects(current.verify(), /confianza/)
  await assert.rejects(shared.verify(), /confianza/)
  const fresh = await spaces.bindFolderScope(execution)
  await fresh.verify()

  // Simulate replacing the authorized root by a real junction to another directory.
  await rename(root, path.join(profile, 'old-root'))
  await symlink(outside, root, linkType)
  await assert.rejects(fresh.verify(), /confianza/)
  await assert.rejects(spaces.bindFolderScope(execution), /confianza/)
  await assert.rejects(restrictedFileOperations(fresh).write.writeFile(path.join(fresh.root.path, 'secret.txt'), 'forbidden'), /confianza/)
  assert.equal(await readFile(path.join(outside, 'secret.txt'), 'utf8'), 'outside fixture')
  spaces.remove(workspaceId)
  await assert.rejects(fresh.verify(), /vínculo/)
  console.log(`E3.4: alcance, rutas, revocación, operaciones nativas Pi denegadas y enlaces ${linkType} reales OK (herramientas deshabilitadas)`)
} finally {
  db.close()
  if (path.dirname(profile) === temp && path.basename(profile).startsWith('cas-restricted-files-test-')) await rm(profile, { recursive: true, force: true })
}
