import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { environmentRequest, validEnvironmentRequest } from '../electron/environment-ipc'
import { openDatabase } from '../electron/database'
import { repositories } from '../electron/repositories'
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
for (const capability of Object.values(environment.capabilities)) {
  assert.deepEqual(capability, { status: 'unavailable', reason: 'not-implemented' })
}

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
  db.exec("DROP TABLE local_folders; PRAGMA user_version = 2; INSERT INTO chat_sessions VALUES ('legacy', 'session.jsonl');")
  db.close()
  db = openDatabase(profile)
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 3)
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
  const savedEnv = { name: 'Mi entorno', kind: 'Local', machine: 'Esta computadora', host: '', folders: [accepted.folder.path], repos: [], folderIds: { [accepted.folder.path]: pendingId }, worktrees: { [accepted.folder.path]: 'feature/test' } }
  const selection = { env: savedEnv.name, where: 'Local', model: '', effort: '' }
  assert.deepEqual(persistenceRequest(repositories(db), { action: 'save', changes: { prefs: { envs: [savedEnv], envPins: [savedEnv.name] }, defaults: selection } }), {})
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

  db.close()
  db = openDatabase(profile)
  folders = localFolders(db)
  const persisted = persistenceRequest(repositories(db), { action: 'load' }).state as { prefs: { envs: unknown[]; envPins: string[] }; defaults: unknown }
  assert.deepEqual(persisted.prefs.envs, [savedEnv])
  assert.deepEqual(persisted.prefs.envPins, [savedEnv.name])
  assert.deepEqual(persisted.defaults, selection)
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
  const newSelection = await select(workspace, true)
  assert('folder' in newSelection && newSelection.folder.selection.folderId !== pendingId)
  assert.equal(prompts, 3)
  assert.equal(count(), 2)
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
  console.log('E3.2: migración, cancelación, confianza, reinicio, alias, sustitución de carpeta e IPC OK')
} finally {
  db.close()
  if (path.dirname(profile) === temp && path.basename(profile).startsWith('cas-folders-test-')) {
    await rm(profile, { recursive: true, force: true })
  }
}
