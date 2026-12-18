import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { environmentRequest, validEnvironmentRequest } from '../electron/environment-ipc'
import { openDatabase } from '../electron/database'
import { repositories } from '../electron/repositories'
import { workspaces } from '../electron/workspaces'
import { repairWorkspaceFolderLinks } from '../electron/workspace-migration'
import { persistenceRequest } from '../electron/persistence-ipc'
import { localFolders } from '../electron/local-folders'
import { folderConfirmation } from '../electron/folder-confirmation'
import type { FolderTrustChallenge } from '../src/environment-contract'
import { LOCAL_ENVIRONMENT_ID, type EnvironmentRequest } from '../src/environment-contract'
import { validChatRequest } from '../electron/chat-ipc'

const local = LOCAL_ENVIRONMENT_ID
const folderId = 'a0a1a2a3-b4b5-c6c7-d8d9-e0e1e2e3e4e5'
const otherId = '11111111-2222-3333-4444-555555555555'
const localModel = { model: JSON.stringify(['cas-ollama', 'model-a']), effort: 'high' }
const cloudModel = { model: JSON.stringify(['anthropic', 'model-b']), effort: 'medium' }

const snapshot = await environmentRequest({ action: 'snapshot' })
assert('environments' in snapshot)
assert.equal(snapshot.environments.length, 1)
const environment = snapshot.environments[0]
assert.equal(environment.id, local)
assert.equal(environment.kind, 'local')
assert.deepEqual(environment.availability, { status: 'unavailable', reason: 'not-implemented' })
assert.deepEqual(Object.keys(environment.capabilities), ['filesystem.read', 'filesystem.write', 'process.execute'])
assert.deepEqual(environment.capabilities['filesystem.read'], { status: 'unavailable', reason: 'not-verified' })
assert.deepEqual(environment.capabilities['filesystem.write'], { status: 'unavailable', reason: 'not-verified' })
assert.deepEqual(environment.capabilities['process.execute'], { status: 'unavailable', reason: 'not-implemented' })

const inspect = async (inference: typeof localModel, folder?: string) => {
  const request: EnvironmentRequest = {
    action: 'inspect', inference, execution: { environmentId: local, folderId: folder },
  }
  assert(validEnvironmentRequest(request))
  const reply = await environmentRequest(request)
  assert('inspection' in reply)
  return reply.inspection
}
const localInspection = await inspect(localModel, folderId)
const cloudInspection = await inspect(cloudModel, folderId)
// Inference selection never changes the identity or availability of the execution environment.
assert.deepEqual(localInspection.environment, cloudInspection.environment)
assert.deepEqual(localInspection.effectiveCapabilities, cloudInspection.effectiveCapabilities)
assert.deepEqual(localInspection.inference, { selection: localModel, location: 'unknown' })
assert.deepEqual(cloudInspection.inference, { selection: cloudModel, location: 'unknown' })
assert.deepEqual(localInspection.folder, {
  selection: { environmentId: local, folderId }, trust: 'unknown', authorizedCapabilities: [],
})
assert.deepEqual(cloudInspection.folder, localInspection.folder)
assert.deepEqual((await inspect(localModel)).effectiveCapabilities, localInspection.effectiveCapabilities)
assert.equal((await inspect(localModel)).folder, undefined)
assert.deepEqual(await environmentRequest({ action: 'snapshot' }), snapshot)

// Valid UUIDs are references, not proof that a folder or a remote runner exists.
const remoteRequest = { action: 'inspect', execution: { environmentId: otherId }, inference: cloudModel }
assert(validEnvironmentRequest(remoteRequest))
assert('error' in await environmentRequest(remoteRequest))

for (const request of [
  null, [], { action: 'grant' }, { action: 'select-folder', path: 'C:/private' }, { action: 'revoke' },
  { action: 'execute', command: 'whoami' }, { action: 'snapshot', trust: true },
  { action: 'inspect', execution: { environmentId: local, path: 'C:\\Users' } },
  { action: 'inspect', execution: { environmentId: local, folderId: '../private' } },
  { action: 'inspect', execution: { environmentId: local, folderId: folderId + '\n' } },
  Object.create({ action: 'snapshot' }),
  { action: 'inspect', execution: { environmentId: local, folderId, trust: 'granted' } },
  { action: 'inspect', execution: { environmentId: local, folderId, capabilities: ['process.execute'] } },
  { action: 'inspect', execution: { environmentId: local }, inference: { ...localModel, location: 'local' } },
  { action: 'inspect', execution: { environmentId: local }, inference: { model: 'invalid', effort: 'high' } },
  { action: 'inspect', execution: { environmentId: local }, inference: { model: cloudModel.model, effort: 'x'.repeat(101) } },
  { action: 'inspect', execution: { environmentId: 'ssh://unverified' } },
]) {
  assert(!validEnvironmentRequest(request))
  assert('error' in await environmentRequest(request))
}

// Existing Chat wire shapes still accept the same model identity and effort without an execution selection.
assert(validChatRequest({ action: 'send', id: otherId, ...localModel, text: 'Test' }))
assert(validChatRequest({ action: 'retry', id: otherId, ...cloudModel, response: 'answer' }))
console.log('E3.1: identidades, frontera IPC, inferencia independiente, confianza desconocida y capacidades pendientes OK')

const temp = path.resolve(os.tmpdir())
const profile = await mkdtemp(path.join(temp, 'cas-folders-test-'))
let db = openDatabase(profile)
try {
  // Reopen with the exact previous schema and confirm the numbered migration preserves existing state.
  db.exec("DROP TABLE workspace_selected_folders; DROP TABLE workspace_selection; DROP TABLE workspace_folders; DROP TABLE workspaces; DROP TABLE local_folders; PRAGMA user_version = 2; INSERT INTO chat_sessions VALUES ('legacy', 'session.jsonl');")
  db.close()
  db = openDatabase(profile)
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 11)
  assert.equal(db.prepare("SELECT filename FROM chat_sessions WHERE conversation_id = 'legacy'").get()?.filename, 'session.jsonl')
  let folders = localFolders(db)
  const workspace = path.join(profile, 'workspace')
  const legacyPath = path.join(profile, 'legacy')
  await mkdir(workspace)
  await mkdir(legacyPath)
  db.prepare("INSERT INTO preferences VALUES ('legacy-folder-test', ?, 1)").run(JSON.stringify(legacyPath))
  const count = () => Number(db.prepare('SELECT count(*) AS n FROM local_folders').get()?.n)
  assert.equal(count(), 0, 'Legacy paths must not create trust')

  const confirmation = folderConfirmation()
  let challenge: FolderTrustChallenge | undefined
  const waitForChallenge = (canonical: string) => confirmation.request(canonical, value => { challenge = value })
  const rejected = waitForChallenge(workspace)
  assert(challenge)
  assert.equal(challenge.path, workspace)
  assert.equal(confirmation.respond({ token: otherId, accept: true }), false)
  assert.equal(confirmation.respond({ token: challenge.token, accept: true, path: legacyPath }), false)
  assert.equal(confirmation.respond({ token: challenge.token, accept: true, folderId }), false)
  assert.equal(confirmation.respond({ token: challenge.token, accept: 'true' }), false)
  assert.equal(confirmation.respond({ token: challenge.token, accept: false }), true)
  assert.equal(await rejected, false)
  assert.equal(confirmation.respond({ token: challenge.token, accept: true }), false)
  const staleToken = challenge.token
  const abandoned = waitForChallenge(workspace)
  assert.equal(confirmation.respond({ token: staleToken, accept: true }), false)
  confirmation.cancel()
  assert.equal(await abandoned, false)
  assert.equal(confirmation.respond({ token: challenge.token, accept: true }), false)

  let prompts = 0
  let picks = 0
  const select = (chosen: string | null, accept: boolean) => environmentRequest({ action: 'select-folder' }, folders, {
    pick: async () => { picks++; return chosen },
    confirm: async canonical => { prompts++; assert.equal(canonical, await realpath(workspace)); return accept },
  })
  assert.deepEqual(await select(null, true), { cancelled: true })
  assert.equal(prompts, 0)
  assert.equal(count(), 0)
  assert.deepEqual(await select(workspace, false), { cancelled: true })
  assert.equal(prompts, 1)
  const pendingId = String(db.prepare('SELECT id FROM local_folders').get()?.id)
  assert.equal((await folders.inspect(pendingId)).trust, 'not-granted')
  assert.equal(db.prepare('SELECT trusted_at FROM local_folders').get()?.trusted_at, null)

  const accepted = await environmentRequest({ action: 'select-folder' }, folders, {
    pick: async () => { picks++; return path.join(workspace, '.') },
    confirm: async canonical => {
      prompts++
      const decision = waitForChallenge(canonical)
      assert.equal(challenge?.path, await realpath(workspace))
      assert.equal(db.prepare('SELECT trusted_at FROM local_folders').get()?.trusted_at, null)
      assert.equal(confirmation.respond({ token: challenge!.token, accept: true }), true)
      return decision
    },
  })
  assert('folder' in accepted)
  assert.equal(accepted.folder.selection.folderId, pendingId)
  assert.equal(accepted.folder.path, await realpath(workspace))
  const trusted = await folders.inspect(pendingId)
  assert.equal(trusted.trust, 'granted')
  assert.deepEqual(trusted.authorizedCapabilities, [])
  assert.equal(trusted.availability?.status, 'available')
  assert.deepEqual(await environmentRequest({ action: 'trusted-folders' }, folders), { folders: [accepted.folder] })
  assert('error' in await environmentRequest({ action: 'trusted-folders', path: legacyPath }, folders))
  const savedEnv = { name: 'Mi entorno', kind: 'Local', machine: 'Esta computadora', host: '', folders: [accepted.folder.path, legacyPath], repos: [], folderIds: { [accepted.folder.path]: pendingId }, worktrees: { [accepted.folder.path]: 'feature/test' } }
  const selection = { env: savedEnv.name, where: 'Local', model: '', effort: '' }
  const oldPref = db.prepare('INSERT INTO preferences VALUES (?, ?, 1)')
  // Real E3.2 profiles can retain the linked path but lack folderIds. Trust is already in local_folders.
  const pathOnlyEnv = { ...savedEnv, folderIds: {} }
  const conflictingEnv = { ...savedEnv, name: 'Referencia conflictiva', folders: [accepted.folder.path], folderIds: { [accepted.folder.path]: otherId } }
  oldPref.run('pref.envs', JSON.stringify([pathOnlyEnv, conflictingEnv])); oldPref.run('pref.envPins', JSON.stringify([savedEnv.name])); oldPref.run('default.env', JSON.stringify(savedEnv.name))
  const alias = path.join(profile, 'alias')
  if (process.platform === 'win32') {
    try {
      await symlink(workspace, alias, 'junction')
    } catch (error) {
      // Some restricted Windows environments deny junction creation but allow directory symlinks.
      // Both exercise the same realpath/identity check; any failure creating the alternative is fatal.
      if ((error as NodeJS.ErrnoException).code !== 'EPERM' || process.argv.includes('--require-junction')) throw error
      console.warn('Windows: junction rechazada (EPERM); se comprueba el alias con un enlace simbólico real de directorio.')
      await symlink(workspace, alias, 'dir')
    }
  } else {
    await symlink(workspace, alias, 'dir')
  }
  assert.equal(await realpath(alias), await realpath(workspace))
  const viaAlias = await select(alias, false)
  assert.deepEqual(viaAlias, accepted)
  assert.equal(count(), 1)
  assert.equal(prompts, 2)

  db.exec('DROP TABLE workspace_selected_folders; DROP TABLE workspace_selection; DROP TABLE workspace_folders; DROP TABLE workspaces; ALTER TABLE local_folders DROP COLUMN removed; ALTER TABLE local_folders DROP COLUMN pinned; ALTER TABLE local_folders DROP COLUMN revoked_at; ALTER TABLE local_folders DROP COLUMN trust_revision; PRAGMA user_version = 3;')
  db.close()
  db = openDatabase(profile)
  folders = localFolders(db)
  const persisted = persistenceRequest(repositories(db), { action: 'load' }).state as { prefs: { envs: (typeof savedEnv & { id: string; favorite: boolean })[]; envPins: string[] }; defaults: { env: string; workspaceId: string } }
  const migratedId = persisted.prefs.envs[0].id
  assert.deepEqual(persisted.prefs.envs[0], { ...savedEnv, id: migratedId, favorite: true })
  const conflict = persisted.prefs.envs.find(env => env.name === conflictingEnv.name)!
  assert.deepEqual(conflict.folderIds, {}, 'An explicit conflicting UUID must not be replaced')
  assert.equal(db.prepare('SELECT legacy_folder_id FROM workspace_folders WHERE workspace_id = ?').get(conflict.id)?.legacy_folder_id, otherId)
  db.prepare('DELETE FROM workspaces WHERE id = ?').run(conflict.id)
  assert.deepEqual(persisted.prefs.envPins, [savedEnv.name])
  assert.equal(persisted.defaults.env, selection.env)
  assert.equal(persisted.defaults.workspaceId, migratedId)
  assert.equal(count(), 1)
  assert.equal(db.prepare("SELECT count(*) AS n FROM preferences WHERE key IN ('pref.envs','pref.envPins','default.env')").get()?.n, 0)
  const originalTrust = { ...db.prepare('SELECT * FROM local_folders WHERE id = ?').get(pendingId) }
  // Reproduce the already-migrated v4 profile, including the original schema and the missing link.
  db.prepare('UPDATE workspace_folders SET folder_id = NULL, legacy_path = ? WHERE workspace_id = ? AND folder_id = ?').run(accepted.folder.path, migratedId, pendingId)
  db.exec('DROP TABLE workspace_selected_folders; ALTER TABLE local_folders DROP COLUMN removed; ALTER TABLE local_folders DROP COLUMN pinned; ALTER TABLE workspace_folders DROP COLUMN legacy_folder_id; PRAGMA user_version = 4;')
  db.close()
  db = openDatabase(profile)
  folders = localFolders(db)
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 11)
  assert.deepEqual({ ...db.prepare('SELECT * FROM local_folders WHERE id = ?').get(pendingId) }, originalTrust)
  const recovered = workspaces(db, folders).state()
  assert.deepEqual(recovered.workspaces, [{ ...savedEnv, id: migratedId, favorite: true }])
  assert.equal(recovered.selection.workspaceId, migratedId)
  assert.equal((await folders.registry()).find(folder => folder.folderId === pendingId)?.workspaces[0]?.id, migratedId)
  assert.equal((await folders.inspect(pendingId)).trust, 'granted')
  assert.equal(db.prepare('SELECT count(*) AS n FROM workspace_folders WHERE folder_id IS NULL').get()?.n, 1, 'Unregistered legacy path must stay unresolved')
  db.close()
  db = openDatabase(profile)
  folders = localFolders(db)
  assert.deepEqual(workspaces(db, folders).state(), recovered, 'Repair is idempotent after reopening')
  let spaces = workspaces(db, folders)
  const request = (value: unknown) => environmentRequest(value, folders, undefined, spaces)
  const second = await request({ action: 'create-workspace', draft: { name: 'Segundo', folders: [{ folderId: pendingId, branch: 'main' }] } })
  assert('workspaceState' in second && second.workspaceId)
  const secondId = second.workspaceId
  assert.equal(count(), 1)
  assert('error' in await request({ action: 'create-workspace', draft: { name: 'Falso', folders: [{ legacyPath }] } }))
  for (const forged of [
    { action: 'create-workspace', draft: { name: 'Falso', folders: [{ folderId: pendingId, trust: true }] } },
    { action: 'create-workspace', draft: { name: 'Falso', folders: [{ folderId: pendingId }, { folderId: pendingId }] } },
    { action: 'select-workspace', selection: { workspaceId: migratedId, folderId: pendingId } },
    { action: 'favorite-workspace', workspaceId: migratedId, favorite: 'true' },
    { action: 'update-workspace', workspaceId: migratedId, draft: { name: 'Falso', folders: [], machine: 'SSH' } },
  ]) assert('error' in await request(forged))
  assert.deepEqual(persistenceRequest(repositories(db), { action: 'save', changes: { prefs: { envs: [], envPins: [] }, defaults: { env: 'Falso' } } }), {})
  assert.equal(spaces.state().selection.workspaceId, migratedId)
  assert.equal(spaces.state().workspaces.length, 2)
  assert('error' in await request({ action: 'update-workspace', workspaceId: migratedId, draft: { name: 'Falso', folders: [{ folderId: otherId }] } }))
  const renamed = await request({ action: 'update-workspace', workspaceId: migratedId, draft: { name: 'Renombrado', folders: [{ folderId: pendingId, branch: 'feature/test' }, { legacyPath }] } })
  assert('workspaceState' in renamed && renamed.workspaceId === migratedId && renamed.workspaceState.selection.env === 'Renombrado')
  assert.equal(renamed.workspaceState.workspaces.find(w => w.id === migratedId)?.favorite, true)
  assert('error' in await request({ action: 'inspect', execution: { environmentId: local, workspaceId: secondId, folderId: otherId } }))
  const linked = await request({ action: 'inspect', execution: { environmentId: local, workspaceId: secondId, folderId: pendingId } })
  assert('inspection' in linked && linked.inspection.folder?.trust === 'granted')
  assert('workspaceState' in await request({ action: 'delete-workspace', workspaceId: secondId }))
  assert.equal((await folders.inspect(pendingId)).trust, 'granted')
  assert.equal(await realpath(workspace), accepted.folder.path)
  assert('workspaceState' in await request({ action: 'favorite-workspace', workspaceId: migratedId, favorite: false }))
  assert('workspaceState' in await request({ action: 'select-workspace', selection: { workspaceId: migratedId } }))
  assert.deepEqual(await environmentRequest({ action: 'trusted-folders' }, folders), { folders: [accepted.folder] })
  assert.equal((await folders.inspect(pendingId)).trust, 'granted')
  assert.deepEqual(await select(workspace, false), accepted)
  assert.equal(prompts, 2, 'Previously granted folder must not prompt again after restart')
  for (const inference of [localModel, cloudModel, { ...localModel, effort: 'low' }]) {
    const reply = await environmentRequest({ action: 'inspect', execution: { environmentId: local, folderId: pendingId }, inference }, folders)
    assert('inspection' in reply)
    assert.equal(reply.inspection.folder?.trust, 'granted')
    assert.deepEqual(reply.inspection.folder?.authorizedCapabilities, [])
    assert(Object.values(reply.inspection.effectiveCapabilities).every(cap => cap.status === 'unavailable'))
    assert.equal(reply.inspection.inference?.location, 'unknown')
  }
  assert.equal(prompts, 2)
  const beforeForged = picks
  assert('error' in await environmentRequest({ action: 'select-folder', path: legacyPath, trust: true }, folders, {
    pick: async () => { picks++; return legacyPath }, confirm: async () => true,
  }))
  assert.equal(picks, beforeForged)
  assert.equal(count(), 1)

  const moved = path.join(profile, 'moved')
  await rename(workspace, moved)
  const missing = await folders.inspect(pendingId)
  assert.equal(missing.trust, 'unknown')
  assert.equal(missing.availability?.status, 'unavailable')
  assert.deepEqual(await environmentRequest({ action: 'trusted-folders' }, folders), { folders: [] })
  assert('error' in await select(workspace, true))
  assert('error' in await select(alias, true), 'A broken directory alias must not grant trust')
  const file = path.join(profile, 'not-a-folder.txt')
  await writeFile(file, 'fixture')
  assert('error' in await select(file, true))
  await mkdir(workspace)
  const replacement = await folders.inspect(pendingId)
  assert.equal(replacement.trust, 'unknown')
  assert.deepEqual(replacement.availability, { status: 'unavailable', reason: 'folder-changed' })
  let unexpectedPrompts = 0
  const noPrompt = async () => { unexpectedPrompts++; return true }
  assert('error' in await folders.reauthorize(pendingId, noPrompt))
  assert.equal(count(), 1)
  assert(folders.revoke(pendingId))
  const revokedReplacement = await folders.inspect(pendingId)
  assert.equal(revokedReplacement.trust, 'revoked')
  assert.deepEqual(revokedReplacement.availability, { status: 'unavailable', reason: 'folder-changed' })
  assert('error' in await folders.reauthorize(pendingId, noPrompt))
  assert.equal(unexpectedPrompts, 0)
  const newSelection = await select(workspace, true)
  assert('folder' in newSelection && newSelection.folder.selection.folderId !== pendingId)
  assert.equal(prompts, 3)
  assert.equal(count(), 2)
  const replacementId = newSelection.folder.selection.folderId
  let trustChanges = 0
  folders = localFolders(db, confirmation.cancel, () => { trustChanges++ })
  spaces = workspaces(db, folders)
  const firstShared = await request({ action: 'update-workspace', workspaceId: migratedId, draft: { name: 'Renombrado', folders: [{ folderId: replacementId }] } })
  assert('workspaceState' in firstShared)
  const otherShared = await request({ action: 'create-workspace', draft: { name: 'Otro', folders: [{ folderId: replacementId }] } })
  assert('workspaceState' in otherShared && otherShared.workspaceId)
  const otherSharedId = otherShared.workspaceId
  const registryBefore = await request({ action: 'folder-registry' })
  assert('folderRegistry' in registryBefore)
  assert.equal(registryBefore.folderRegistry.find(item => item.folderId === replacementId)?.workspaces.length, 2)
  assert.deepEqual(await request({ action: 'revoke-folder', folderId: replacementId }), { revoked: true })
  const registryAfter = await request({ action: 'folder-registry' })
  assert('folderRegistry' in registryAfter)
  const revokedEntry = registryAfter.folderRegistry.find(item => item.folderId === replacementId)
  assert.equal(revokedEntry?.status.trust, 'revoked')
  assert.deepEqual(revokedEntry?.status.availability, { status: 'unavailable', reason: 'revoked' })
  assert.equal(revokedEntry?.canRevoke, false)
  assert.equal(revokedEntry?.workspaces.length, 2)
  for (const workspaceId of [migratedId, otherSharedId]) {
    const inspected = await request({ action: 'inspect', execution: { environmentId: local, workspaceId, folderId: replacementId } })
    assert('inspection' in inspected && inspected.inspection.folder?.trust === 'revoked')
    assert.deepEqual(inspected.inspection.folder.authorizedCapabilities, [])
  }
  assert.deepEqual(await request({ action: 'trusted-folders' }), { folders: [] })
  assert('error' in await request({ action: 'select-workspace', selection: { folderId: replacementId } }))
  assert('error' in await request({ action: 'revoke-folder', folderId: otherId, path: workspace }))
  let promptReady!: () => void
  const ready = new Promise<void>(resolve => { promptReady = resolve })
  const pendingReauth = folders.reauthorize(replacementId, canonical => {
    const answer = waitForChallenge(canonical)
    promptReady()
    return answer
  })
  await ready
  const revokedToken = challenge!.token
  assert.deepEqual(await request({ action: 'revoke-folder', folderId: replacementId }), { revoked: true })
  assert.equal(confirmation.respond({ token: revokedToken, accept: true }), false)
  assert.deepEqual(await pendingReauth, { cancelled: true })
  db.close()
  db = openDatabase(profile)
  folders = localFolders(db, confirmation.cancel, () => { trustChanges++ })
  spaces = workspaces(db, folders)
  assert.equal(spaces.state().selection.workspaceId, migratedId)
  assert.equal(spaces.state().workspaces.find(w => w.id === otherSharedId)?.folderIds[accepted.folder.path], replacementId)
  assert.equal((await folders.inspect(replacementId)).trust, 'revoked')
  const linkedBefore = spaces.state().workspaces
  const noPicker = async () => { assert.fail('Reauthorization must not ask to select a folder'); return null }
  assert('error' in await environmentRequest({ action: 'reauthorize-folder', folderId: replacementId, path: workspace }, folders, { pick: noPicker, confirm: noPrompt }))
  assert.deepEqual(await environmentRequest({ action: 'reauthorize-folder', folderId: replacementId }, folders, { pick: noPicker, confirm: async () => false }), { cancelled: true })
  assert.equal((await folders.inspect(replacementId)).trust, 'revoked')
  const beforeRestore = trustChanges
  const reauthorized = await environmentRequest({ action: 'reauthorize-folder', folderId: replacementId }, folders, { pick: noPicker, confirm: async canonical => { assert.equal(canonical, await realpath(workspace)); return true } })
  assert.deepEqual(reauthorized, newSelection)
  assert.equal(trustChanges, beforeRestore + 1)
  assert.deepEqual(spaces.state().workspaces, linkedBefore)
  assert.equal((await folders.inspect(replacementId)).trust, 'granted')
  const untrustedMigrationPath = path.join(profile, 'untrusted-migration')
  const revokedMigrationPath = path.join(profile, 'revoked-migration')
  await mkdir(untrustedMigrationPath)
  await mkdir(revokedMigrationPath)
  assert.deepEqual(await folders.select(async () => untrustedMigrationPath, async () => false), { cancelled: true })
  const untrustedMigrationId = String(db.prepare('SELECT id FROM local_folders WHERE path = ?').get(await realpath(untrustedMigrationPath))?.id)
  const revokedMigrationSelection = await folders.select(async () => revokedMigrationPath, async () => true)
  assert('folder' in revokedMigrationSelection)
  const revokedMigrationId = revokedMigrationSelection.folder.selection.folderId
  assert(folders.revoke(revokedMigrationId))
  // E3.5.2: upgrade the temporary two-consent schema, preserving original trust and links.
  db.exec('DROP TABLE workspace_selected_folders; ALTER TABLE local_folders DROP COLUMN removed; ALTER TABLE local_folders DROP COLUMN pinned; ALTER TABLE local_folders ADD COLUMN local_execution_at INTEGER CHECK (local_execution_at IS NULL OR (local_execution_at >= 0 AND trusted_at IS NOT NULL AND revoked_at IS NULL)); PRAGMA user_version = 6;')
  const priorTrust = db.prepare('SELECT id, trusted_at, revoked_at, trust_revision FROM local_folders ORDER BY id').all()
  db.close()
  db = openDatabase(profile)
  folders = localFolders(db, confirmation.cancel)
  spaces = workspaces(db, folders)
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 11)
  assert.deepEqual(db.prepare('SELECT id, trusted_at, revoked_at, trust_revision FROM local_folders ORDER BY id').all(), priorTrust)
  assert.deepEqual(spaces.state().workspaces, linkedBefore)
  assert.equal((await folders.inspect(untrustedMigrationId)).trust, 'not-granted')
  assert.equal((await folders.inspect(revokedMigrationId)).trust, 'revoked')
  assert.equal(await folders.trustedRoot(untrustedMigrationId), undefined)
  assert.equal(await folders.trustedRoot(revokedMigrationId), undefined)
  assert((await folders.registry()).every(item => !item.pinned))
  assert(!validEnvironmentRequest({ action: 'pin-folder', folderId: replacementId, pinned: 'true' }))
  assert(!validEnvironmentRequest({ action: 'pin-folder', folderId: replacementId, pinned: true, trust: 'granted' }))
  assert('error' in await environmentRequest({ action: 'pin-folder', folderId: otherId, pinned: true }, folders))
  assert.deepEqual(await environmentRequest({ action: 'pin-folder', folderId: replacementId, pinned: true }, folders), { pinned: true })
  assert.equal((await folders.registry())[0].folderId, replacementId)
  const executionSelection = { environmentId: local, workspaceId: migratedId, folderId: replacementId, mode: 'local-trusted' as const }
  await assert.rejects(spaces.bindFolderScope({ ...executionSelection, mode: 'local-isolated' }))
  const executionRequest = { action: 'authorize-local-execution', folderId: replacementId }
  assert(!validEnvironmentRequest(executionRequest))
  assert(!validEnvironmentRequest({ action: 'inspect', execution: { environmentId: local, mode: 'arbitrary' } }))
  assert('error' in await environmentRequest(executionRequest, folders, { pick: noPicker, confirm: noPrompt }))
  const executionRoot = await folders.trustedRoot(replacementId)
  assert(executionRoot)
  const boundExecution = await spaces.bindFolderScope(executionSelection)
  await boundExecution.verify()
  for (const workspaceId of [migratedId, otherSharedId]) {
    const reply = await environmentRequest({ action: 'inspect', execution: { environmentId: local, workspaceId, folderId: replacementId, mode: 'local-trusted' }, inference: workspaceId === migratedId ? localModel : cloudModel }, folders, undefined, spaces)
    assert('inspection' in reply && reply.inspection.folder?.trust === 'granted')
    assert.equal(reply.inspection.folder.localExecutionAuthorized, true)
    assert.deepEqual(reply.inspection.folder.authorizedCapabilities, [])
    assert(Object.values(reply.inspection.effectiveCapabilities).every(capability => capability.status === 'unavailable'))
  }
  const isolated = await environmentRequest({ action: 'inspect', execution: { environmentId: local, folderId: replacementId, mode: 'local-isolated' } }, folders)
  assert('inspection' in isolated && isolated.inspection.mode === 'local-isolated')
  assert(Object.values(isolated.inspection.effectiveCapabilities).every(capability => capability.status === 'unavailable'))
  db.close()
  db = openDatabase(profile)
  folders = localFolders(db, confirmation.cancel)
  spaces = workspaces(db, folders)
  assert.equal((await folders.registry())[0].folderId, replacementId)
  assert((await folders.registry())[0].pinned)
  assert.deepEqual(await environmentRequest({ action: 'pin-folder', folderId: replacementId, pinned: false }, folders), { pinned: false })
  assert.equal((await folders.registry()).find(item => item.folderId === replacementId)?.pinned, false)
  assert.deepEqual(await folders.trustedRoot(replacementId), executionRoot)
  const activeExecution = await spaces.bindFolderScope(executionSelection)
  folders.revoke(replacementId)
  assert.equal(await folders.trustedRoot(replacementId), undefined)
  await assert.rejects(activeExecution.verify())
  await assert.rejects(spaces.bindFolderScope(executionSelection))
  assert.deepEqual(await folders.reauthorize(replacementId, async () => false), { cancelled: true })
  await assert.rejects(spaces.bindFolderScope(executionSelection))
  assert('folder' in await folders.reauthorize(replacementId, async () => true))
  await assert.rejects(activeExecution.verify())
  await (await spaces.bindFolderScope(executionSelection)).verify()
  assert.deepEqual(await folders.select(async () => workspace, noPrompt), newSelection)
  console.log('E3.5.2: migración, confianza única, persistencia, alcance compartido, revocación y aislamiento indisponible OK')
  // A real Windows directory ACL denies enumeration for this fixture only, then is restored.
  if (process.platform === 'win32') {
    const account = spawnSync('whoami.exe', [], { encoding: 'utf8' })
    assert.equal(account.status, 0, account.stderr)
    const denied = path.join(profile, 'access-denied')
    await mkdir(denied)
    const allowed = await folders.select(async () => denied, async () => true)
    assert('folder' in allowed)
    const principal = account.stdout.trim()
    const acl = (args: string[]) => spawnSync('icacls.exe', [denied, ...args], { encoding: 'utf8' })
    const change = acl(['/deny', principal + ':(RD)'])
    assert.equal(change.status, 0, change.stderr || change.stdout)
    try {
      const inaccessible = await folders.inspect(allowed.folder.selection.folderId)
      assert.equal(inaccessible.trust, 'unknown')
      assert.equal(inaccessible.availability?.status, 'unavailable')
      assert('error' in await folders.reauthorize(allowed.folder.selection.folderId, noPrompt))
      assert.equal(unexpectedPrompts, 0)
      assert('error' in await folders.select(async () => denied, async () => true))
    } finally {
      const restored = acl(['/remove:d', principal])
      assert.equal(restored.status, 0, restored.stderr || restored.stdout)
    }
    assert.equal((await folders.inspect(allowed.folder.selection.folderId)).trust, 'granted')
  }
  assert('workspaceState' in await request({ action: 'update-workspace', workspaceId: migratedId, draft: { name: 'Renombrado', folders: [] } }))
  assert('workspaceState' in await request({ action: 'delete-workspace', workspaceId: otherSharedId }))
  assert.equal((await folders.inspect(replacementId)).trust, 'granted')
  assert('workspaceState' in await request({ action: 'delete-workspace', workspaceId: migratedId }))
  assert.equal(spaces.state().selection.env, 'Sin proyecto')
  const recoveryProbe = await spaces.save({ name: 'Prueba de recuperación segura', folders: [] })
  const revokedPath = path.join(profile, 'revoked-legacy')
  await mkdir(revokedPath)
  const revokedSelection = await folders.select(async () => revokedPath, async () => true)
  assert('folder' in revokedSelection)
  const revokedId = revokedSelection.folder.selection.folderId
  assert(folders.revoke(revokedId))
  const noInference = [workspace, alias, legacyPath, path.join(profile, 'missing')]
  const insertLegacy = db.prepare('INSERT INTO workspace_folders (workspace_id, position, legacy_path) VALUES (?, ?, ?)')
  noInference.forEach((candidate, position) => insertLegacy.run(recoveryProbe, position, candidate))
  insertLegacy.run(recoveryProbe, noInference.length, revokedSelection.folder.path)
  const beforeRecovery = db.prepare('SELECT * FROM local_folders ORDER BY id').all()
  repairWorkspaceFolderLinks(db)
  assert.deepEqual(db.prepare('SELECT * FROM local_folders ORDER BY id').all(), beforeRecovery, 'Recovery must never alter trust records')
  const probe = spaces.state().workspaces.find(w => w.id === recoveryProbe)!
  assert.deepEqual(probe.folderIds, { [revokedSelection.folder.path]: revokedId }, 'Ambiguous identities, aliases and unknown paths must not be inferred')
  assert.equal((await folders.inspect(revokedId)).trust, 'revoked')
  // Quitar is list visibility only; the working selection, trust and links survive.
  const removedPath = path.join(profile, 'removed-folder')
  await mkdir(removedPath)
  const diskFile = path.join(removedPath, 'preserve.txt')
  await writeFile(diskFile, 'unchanged')
  const tracked = await folders.select(async () => removedPath, async () => true)
  assert('folder' in tracked)
  const removedId = tracked.folder.selection.folderId
  const keepPath = path.join(profile, 'remaining-folder')
  await mkdir(keepPath)
  const kept = await folders.select(async () => keepPath, async () => true)
  assert('folder' in kept)
  const keptId = kept.folder.selection.folderId
  const workspaceA = await spaces.save({ name: 'Remove A', folders: [{ folderId: removedId }, { folderId: keptId, branch: 'feature/kept' }] })
  const workspaceB = await spaces.save({ name: 'Remove B', folders: [{ folderId: removedId }] })
  spaces.favorite(workspaceA, true)
  await spaces.select({ folderId: removedId })
  // Upgrade the former single-folder selection without losing its identity.
  db.prepare('UPDATE workspace_selection SET folder_id = ? WHERE singleton = 1').run(removedId)
  db.exec('DROP TABLE workspace_selected_folders; PRAGMA user_version = 8;')
  db.close()
  db = openDatabase(profile)
  folders = localFolders(db)
  spaces = workspaces(db, folders)
  assert.equal(spaces.state().selection.folderId, removedId)
  const scope = await spaces.bindFolderScope({ environmentId: local, workspaceId: workspaceA, folderId: removedId, mode: 'local-trusted' })
  assert.deepEqual(await environmentRequest({ action: 'pin-folder', folderId: removedId, pinned: true }, folders), { pinned: true })
  assert(!validEnvironmentRequest({ action: 'remove-folder', folderId: removedId, path: removedPath }))
  assert('error' in await environmentRequest({ action: 'remove-folder', folderId: otherId }, folders, undefined, spaces))
  const removal = await environmentRequest({ action: 'remove-folder', folderId: removedId }, folders, undefined, spaces)
  assert('workspaceState' in removal)
  assert.equal(removal.workspaceState.selection.folderId, removedId)
  assert.deepEqual(removal.workspaceState.workspaces.find(item => item.id === workspaceA)?.folders, [tracked.folder.path, kept.folder.path])
  assert.equal(removal.workspaceState.workspaces.find(item => item.id === workspaceA)?.worktrees[kept.folder.path], 'feature/kept')
  assert.equal(removal.workspaceState.workspaces.find(item => item.id === workspaceA)?.favorite, true)
  assert.deepEqual(removal.workspaceState.workspaces.find(item => item.id === workspaceB)?.folders, [tracked.folder.path])
  assert.equal(await readFile(diskFile, 'utf8'), 'unchanged')
  await scope.verify()
  // Configuration registers identities (including a previously removed one) without granting trust.
  const independent = path.join(profile, 'independent-folder')
  await mkdir(independent)
  const registered = await environmentRequest({ action: 'register-folder' }, folders, { pick: async () => independent, confirm: noPrompt }, spaces)
  assert('folder' in registered)
  const independentId = registered.folder.selection.folderId
  assert.equal((await folders.inspect(independentId)).trust, 'not-granted')
  assert(!validEnvironmentRequest({ action: 'select-workspace', selection: { folderIds: [independentId, independentId] } }))
  const multi = { action: 'select-workspace', selection: { folderIds: [keptId, independentId] } }
  const beforeMulti = spaces.state().selection
  assert(!validEnvironmentRequest({ action: 'resolve-workspace', selection: { workspaceId: workspaceA, folderId: keptId } }))
  const resolvedDraft = { action: 'resolve-workspace', selection: { folderIds: [keptId, independentId] } }
  assert.deepEqual(await environmentRequest(resolvedDraft, folders, { pick: noPicker, confirm: async () => false }, spaces), { cancelled: true })
  assert.deepEqual(spaces.state().selection, beforeMulti)
  assert.deepEqual(await environmentRequest(multi, folders, { pick: noPicker, confirm: async () => false }, spaces), { cancelled: true })
  assert.deepEqual(spaces.state().selection, beforeMulti)
  let multiPrompts = 0
  const selectedMulti = await environmentRequest(multi, folders, { pick: noPicker, confirm: async canonical => { multiPrompts++; assert.equal(canonical, await realpath(independent)); return true } }, spaces)
  assert('workspaceState' in selectedMulti)
  assert.deepEqual(selectedMulti.workspaceState.selection.folderIds, [keptId, independentId])
  assert.equal(selectedMulti.workspaceState.selection.env, '2 carpetas')
  assert.equal(multiPrompts, 1)
  assert('workspaceState' in await environmentRequest(multi, folders, { pick: noPicker, confirm: noPrompt }, spaces))
  const persistedSelection = spaces.state().selection
  const resolvedWorkspace = await environmentRequest({ action: 'resolve-workspace', selection: { workspaceId: workspaceA } }, folders, { pick: noPicker, confirm: noPrompt }, spaces)
  assert('resolvedSelection' in resolvedWorkspace && resolvedWorkspace.resolvedSelection.workspaceId === workspaceA)
  assert.deepEqual(await environmentRequest({ action: 'resolve-workspace', selection: {} }, folders, undefined, spaces), { resolvedSelection: { env: 'Sin proyecto' } })
  assert.deepEqual(spaces.state().selection, persistedSelection)
  const directScope = await spaces.bindFolderScope({ environmentId: local, folderId: independentId, folderIds: [keptId, independentId], mode: 'local-trusted' })
  await directScope.verify()
  await assert.rejects(spaces.bindFolderScope({ environmentId: local, folderId: removedId, folderIds: [keptId, independentId], mode: 'local-trusted' }))
  db.close()
  db = openDatabase(profile)
  folders = localFolders(db)
  spaces = workspaces(db, folders)
  assert.deepEqual(spaces.state().selection.folderIds, [keptId, independentId])
  assert('workspaceState' in await environmentRequest({ action: 'remove-folder', folderId: independentId }, folders, undefined, spaces))
  assert.equal(spaces.state().selection.folderId, keptId)
  assert.deepEqual(spaces.state().selection.folderIds, [keptId, independentId])
  assert.equal((await folders.inspect(independentId)).trust, 'granted')
  console.log('Carpetas múltiples: registro sin confianza, selección con consentimiento único, cancelación y persistencia OK')
  await spaces.save({ name: 'Remove B', folders: [{ folderId: removedId }] }, workspaceB)
  const removedEntry = (await folders.registry()).find(item => item.folderId === removedId)!
  assert.equal(removedEntry.removed, true)
  assert.equal(removedEntry.pinned, true)
  assert.equal(removedEntry.status.trust, 'granted')
  assert.equal(removedEntry.workspaces.length, 2)
  assert('error' in await environmentRequest({ action: 'pin-folder', folderId: removedId, pinned: true }, folders))
  db.close()
  db = openDatabase(profile)
  folders = localFolders(db)
  spaces = workspaces(db, folders)
  assert.deepEqual((await folders.registry()).find(item => item.folderId === removedId), removedEntry)
  assert((await folders.trustedFolders()).some(item => item.selection.folderId === removedId))
  assert.deepEqual(await folders.select(async () => removedPath, noPrompt), tracked)
  assert.equal((await folders.registry()).find(item => item.folderId === removedId)?.removed, false)
  assert.deepEqual(spaces.state().workspaces.find(item => item.id === workspaceB)?.folders, [tracked.folder.path])
  assert.equal(await readFile(diskFile, 'utf8'), 'unchanged')
  console.log('Carpetas de Code: fijación persistente, quitar de la lista sin revocar ni desvincular, y agregar de nuevo sin pérdida de archivos OK')
  console.log('E3.3: preferencia sin UUID, reparación v4, reapertura y recuperación conservadora OK')
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  console.log('E3.2: migración, cancelación, confianza, reinicio, alias, sustitución de carpeta e IPC OK')
  console.log('E3.3: migración de entornos, identidad, vínculos compartidos, revocación y nueva autorización OK')
} finally {
  db.close()
  if (path.dirname(profile) === temp && path.basename(profile).startsWith('cas-folders-test-')) {
    await rm(profile, { recursive: true, force: true })
  }
}
