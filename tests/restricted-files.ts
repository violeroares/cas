import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createEditTool, createFindTool, createLsTool, createWriteTool } from '@earendil-works/pi-coding-agent'
import { openDatabase } from '../electron/database'
import { environmentRequest, validEnvironmentRequest } from '../electron/environment-ipc'
import { localFolders } from '../electron/local-folders'
import { createLocalFileTools } from '../electron/local-file-tools'
import { restrictedFileOperations, scopedPathComponents } from '../electron/restricted-file-tools'
import { workspaces } from '../electron/workspaces'
import { LOCAL_ENVIRONMENT_ID } from '../src/environment-contract'
import { executionProtection } from '../electron/execution-protection'

const temp = path.resolve(os.tmpdir())
const profile = await mkdtemp(path.join(temp, 'cas-restricted-files-test-'))
const privateProfile = path.join(profile, 'cas-private-profile')
await mkdir(privateProfile)
const db = openDatabase(privateProfile)
const protection = executionProtection(privateProfile)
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

  // E3.5.3 exercises the actual Pi tools in Local trusted, without exposing them via IPC.
  await writeFile(path.join(other, 'other.txt'), 'second root')
  await link(path.join(outside, 'secret.txt'), path.join(root, 'hardlink.txt'))
  const direct = createLocalFileTools(await spaces.bindLocalFileScopes({ folderId }), protection)
  const multi = createLocalFileTools(await spaces.bindLocalFileScopes({ folderIds: [folderId, otherId] }), protection)
  const multiWorkspace = await spaces.save({ name: 'Múltiple', folders: [{ folderId }, { folderId: otherId }] })
  const named = createLocalFileTools(await spaces.bindLocalFileScopes({ workspaceId: multiWorkspace }), protection)
  // A broad trusted root or an explicitly trusted private profile never overrides the CAS exclusion.
  const credentialFile = path.join(privateProfile, 'credentials.bin')
  await writeFile(credentialFile, 'fixture-private-credential')
  await symlink(privateProfile, path.join(root, 'profile-link'), linkType)
  await link(credentialFile, path.join(root, 'profile-hardlink.bin'))
  const broad = await folders.select(async () => profile, async () => true)
  const internal = await folders.select(async () => privateProfile, async () => true)
  assert('folder' in broad && 'folder' in internal)
  const broadId = broad.folder.selection.folderId, privateId = internal.folder.selection.folderId
  const broadScope = createLocalFileTools(await spaces.bindLocalFileScopes({ folderId: broadId }), protection)
  const privateScope = createLocalFileTools(await spaces.bindLocalFileScopes({ folderId: privateId }), protection)
  const broadMulti = createLocalFileTools(await spaces.bindLocalFileScopes({ folderIds: [folderId, broadId] }), protection)
  const broadWorkspace = await spaces.save({ name: 'Amplio', folders: [{ folderId }, { folderId: broadId }] })
  const broadNamed = createLocalFileTools(await spaces.bindLocalFileScopes({ workspaceId: broadWorkspace }), protection)
  for (const access of [broadScope, privateScope, broadMulti, broadNamed]) {
    await assert.rejects(access.tools[0].execute('private-read', { path: credentialFile }), /internos/)
    await assert.rejects(access.tools[1].execute('private-write', { path: path.join(privateProfile, 'new.txt'), content: 'denied' }), /internos/)
    await assert.rejects(access.tools[2].execute('private-edit', { path: credentialFile, edits: [{ oldText: 'fixture', newText: 'modified' }] }), /internos/)
  }
  await assert.rejects(direct.tools[0].execute('profile-link', { path: 'profile-link/credentials.bin' }))
  await assert.rejects(direct.tools[0].execute('profile-hardlink', { path: 'profile-hardlink.bin' }))
  await assert.doesNotMatch(JSON.stringify(await broadScope.tools[3].execute('private-ls', { path: '.' })), /cas-private-profile/)
  await assert.doesNotMatch(JSON.stringify(await broadScope.tools[4].execute('private-find', { pattern: '*' })), /cas-private-profile|credentials\.bin/)
  assert.equal(await readFile(credentialFile, 'utf8'), 'fixture-private-credential')
  await assert.rejects(stat(path.join(privateProfile, 'new.txt')), { code: 'ENOENT' })
  assert.equal(direct.cwd, scope.root.path)
  const [read, writeLocal, editFile, list, search] = direct.tools
  assert.match(JSON.stringify(await read.execute('r', { path: 'inside.txt' })), /inside fixture/)
  process.env.CAS_TEST_SECRET = 'fixture-known-secret'
  try {
    await writeFile(path.join(root, 'sensitive.txt'), 'before fixture-known-secret after')
    const sensitive = await read.execute('redacted-read', { path: 'sensitive.txt' })
    assert.match(JSON.stringify(sensitive), /before \[REDACTADO\] after/)
    assert.doesNotMatch(JSON.stringify(sensitive), /fixture-known-secret/)
    assert.equal(await readFile(path.join(root, 'sensitive.txt'), 'utf8'), 'before fixture-known-secret after')
    const edited = await direct.tools[2].execute('redacted-edit', { path: 'sensitive.txt', edits: [{ oldText: 'after', newText: 'updated' }] })
    assert.doesNotMatch(JSON.stringify(edited), /fixture-known-secret/)
    assert.equal(await readFile(path.join(root, 'sensitive.txt'), 'utf8'), 'before fixture-known-secret updated')
  } finally { delete process.env.CAS_TEST_SECRET }
  await writeLocal.execute('w', { path: 'nested/new.txt', content: 'created' })
  await editFile.execute('e', { path: 'nested/new.txt', edits: [{ oldText: 'created', newText: 'edited' }] })
  assert.equal(await readFile(path.join(root, 'nested', 'new.txt'), 'utf8'), 'edited')
  assert.match(JSON.stringify(await list.execute('l', { path: '.' })), /nested/)
  assert.match(JSON.stringify(await search.execute('f', { pattern: '*.txt' })), /nested\/new\.txt/)
  assert.doesNotMatch(JSON.stringify(await search.execute('f-link', { pattern: '*.txt' })), /hardlink|secret/)
  // Use the matcher Pi already depends on: anchored rules, negations, nested rules and directory pruning.
  await writeFile(path.join(root, '.gitignore'), '/ignored.txt\n*.hide.txt\n!visible.hide.txt\nignored-dir/\n')
  await mkdir(path.join(root, 'ignored-dir'))
  await writeFile(path.join(root, 'ignored.txt'), '')
  await writeFile(path.join(root, 'visible.hide.txt'), '')
  await writeFile(path.join(root, 'hidden.hide.txt'), '')
  await writeFile(path.join(root, 'ignored-dir', 'hidden.txt'), '')
  await writeFile(path.join(root, 'nested', '.gitignore'), '!nested.hide.txt\nlocal.txt\n')
  await writeFile(path.join(root, 'nested', 'nested.hide.txt'), '')
  await writeFile(path.join(root, 'nested', 'ignored.txt'), '')
  await writeFile(path.join(root, 'nested', 'local.txt'), '')
  const found = JSON.stringify(await search.execute('gitignore', { pattern: '*.txt' }))
  assert.match(found, /visible\.hide\.txt/)
  assert.match(found, /nested\/nested\.hide\.txt/)
  assert.match(found, /nested\/ignored\.txt/)
  assert.doesNotMatch(found, /hidden\.hide\.txt|ignored-dir|local\.txt/)
  const nestedFound = JSON.stringify(await search.execute('gitignore-subdirectory', { pattern: '*.txt', path: 'nested' }))
  assert.match(nestedFound, /nested\.hide\.txt/)
  assert.doesNotMatch(nestedFound, /local\.txt/)
  assert.doesNotMatch(JSON.stringify(await search.execute('ignored-directory', { pattern: '*.txt', path: 'ignored-dir' })), /hidden\.txt/)
  for (const invalid of ['escape/secret.txt', 'hardlink.txt', '../outside/secret.txt', path.join(outside, 'secret.txt')]) {
    await assert.rejects(read.execute('denied-read', { path: invalid }))
    await assert.rejects(writeLocal.execute('denied-write', { path: invalid, content: 'forbidden' }))
  }
  await assert.rejects(search.execute('escape-pattern', { pattern: '../outside/*' }))
  await assert.rejects(direct.tools[0].execute('other-denied', { path: path.join(other, 'other.txt') }))
  for (const selection of [multi, named]) {
    assert.equal(selection.cwd, scope.root.path)
    assert.match(JSON.stringify(await selection.tools[0].execute('other', { path: path.join(other, 'other.txt') })), /second root/)
  }
  await assert.rejects(spaces.bindLocalFileScopes({ folderIds: [folderId, 'unknown'] }))
  await assert.rejects(spaces.bindLocalFileScopes({}))
  const aborted = AbortSignal.abort()
  await assert.rejects(writeLocal.execute('cancelled', { path: 'cancelled.txt', content: 'no' }, aborted))
  await assert.rejects(stat(path.join(root, 'cancelled.txt')), { code: 'ENOENT' })
  assert.equal(await readFile(path.join(outside, 'secret.txt'), 'utf8'), 'outside fixture')
  await spaces.save({ name: 'Múltiple', folders: [{ folderId }] }, multiWorkspace)
  await assert.rejects(named.tools[0].execute('unlinked', { path: path.join(other, 'other.txt') }), /vínculo/)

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
  await assert.rejects(read.execute('revoked', { path: 'inside.txt' }), /confianza/)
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
  await assert.rejects(read.execute('old-scope', { path: 'inside.txt' }), /confianza/)
  const freshTools = createLocalFileTools(await spaces.bindLocalFileScopes({ folderId }), protection)
  assert.match(JSON.stringify(await freshTools.tools[0].execute('restored', { path: 'inside.txt' })), /inside fixture/)

  // Simulate replacing the authorized root by a real junction to another directory.
  await rename(root, path.join(profile, 'old-root'))
  await symlink(outside, root, linkType)
  await assert.rejects(fresh.verify(), /confianza/)
  await assert.rejects(freshTools.tools[0].execute('changed-root', { path: 'secret.txt' }), /confianza/)
  await assert.rejects(spaces.bindFolderScope(execution), /confianza/)
  await assert.rejects(restrictedFileOperations(fresh).write.writeFile(path.join(fresh.root.path, 'secret.txt'), 'forbidden'), /confianza/)
  assert.equal(await readFile(path.join(outside, 'secret.txt'), 'utf8'), 'outside fixture')
  spaces.remove(workspaceId)
  await assert.rejects(fresh.verify(), /vínculo/)
  console.log(`E3.4: alcance, rutas, revocación, operaciones nativas Pi denegadas y enlaces ${linkType} reales OK (herramientas deshabilitadas)`)
  console.log('E3.5.3: operaciones nativas Local confiable, selección individual/múltiple/entorno, enlaces y revocación OK')
} finally {
  db.close()
  if (path.dirname(profile) === temp && path.basename(profile).startsWith('cas-restricted-files-test-')) await rm(profile, { recursive: true, force: true })
}
