import assert from 'node:assert/strict'
import { environmentRequest, validEnvironmentRequest } from '../electron/environment-ipc'
import { LOCAL_ENVIRONMENT_ID, type EnvironmentRequest } from '../src/environment-contract'
import { validChatRequest } from '../electron/chat-ipc'

const local = LOCAL_ENVIRONMENT_ID
const folderId = 'a0a1a2a3-b4b5-c6c7-d8d9-e0e1e2e3e4e5'
const otherId = '11111111-2222-3333-4444-555555555555'
const localModel = { model: JSON.stringify(['cas-ollama', 'model-a']), effort: 'high' }
const cloudModel = { model: JSON.stringify(['anthropic', 'model-b']), effort: 'medium' }

const snapshot = environmentRequest({ action: 'snapshot' })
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

const inspect = (inference: typeof localModel, folder?: string) => {
  const request: EnvironmentRequest = {
    action: 'inspect', inference, execution: { environmentId: local, folderId: folder },
  }
  assert(validEnvironmentRequest(request))
  const reply = environmentRequest(request)
  assert('inspection' in reply)
  return reply.inspection
}
const localInspection = inspect(localModel, folderId)
const cloudInspection = inspect(cloudModel, folderId)
// Inference selection never changes the identity or availability of the execution environment.
assert.deepEqual(localInspection.environment, cloudInspection.environment)
assert.deepEqual(localInspection.effectiveCapabilities, cloudInspection.effectiveCapabilities)
assert.deepEqual(localInspection.inference, { selection: localModel, location: 'unknown' })
assert.deepEqual(cloudInspection.inference, { selection: cloudModel, location: 'unknown' })
assert.deepEqual(localInspection.folder, {
  selection: { environmentId: local, folderId }, trust: 'unknown', authorizedCapabilities: [],
})
assert.deepEqual(cloudInspection.folder, localInspection.folder)
assert.deepEqual(inspect(localModel).effectiveCapabilities, localInspection.effectiveCapabilities)
assert.equal(inspect(localModel).folder, undefined)
assert.deepEqual(environmentRequest({ action: 'snapshot' }), snapshot)

// Valid UUIDs are references, not proof that a folder or a remote runner exists.
const remoteRequest = { action: 'inspect', execution: { environmentId: otherId }, inference: cloudModel }
assert(validEnvironmentRequest(remoteRequest))
assert('error' in environmentRequest(remoteRequest))

for (const request of [
  null, [], { action: 'grant' }, { action: 'select-folder' }, { action: 'revoke' },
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
  assert('error' in environmentRequest(request))
}

// Existing Chat wire shapes still accept the same model identity and effort without an execution selection.
assert(validChatRequest({ action: 'send', id: otherId, ...localModel, text: 'Test' }))
assert(validChatRequest({ action: 'retry', id: otherId, ...cloudModel, response: 'answer' }))
console.log('E3.1: identidades, frontera IPC, inferencia independiente, confianza desconocida y capacidades pendientes OK')
