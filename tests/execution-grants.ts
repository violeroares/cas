import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDatabase } from '../electron/database'
import { decidePowerShell } from '../electron/permission-policy'
import { executionGrants, explicitGrant, sqliteGrantStore, type ExplicitGrant } from '../electron/execution-grants'

// Permisos 2.4: explicit grants. Only an explicit choice creates one; an exact match is the only thing that uses one; every invalidation ends it.
const fingerprint = (character: string) => character.repeat(64)
const spec = { scope: 'session' as const, sessionId: 's1', workspaceId: 'w1', folderId: 'f1', identity: 'id-1', signature: 'npm test test @ .', fingerprint: fingerprint('a') }
const context = (overrides: Partial<{ sessionId: string; folderId: string; identity: string }> = {}) => ({ sessionId: overrides.sessionId ?? 's1', folder: { folderId: overrides.folderId ?? 'f1', identity: overrides.identity ?? 'id-1' } })

const grants = executionGrants()
// Nothing grants by itself: there is nothing to match, the policy asks, and a plain object is not a grant.
assert.equal(grants.matches(spec.signature, spec.fingerprint, context()), false)
assert.equal(decidePowerShell('Automático', 'T', { granted: false }).decision, 'ask'); assert.equal(decidePowerShell('Automático', 'T').decision, 'ask')
assert.throws(() => grants.add({ ...spec } as unknown as ExplicitGrant), /elección explícita/)
assert.throws(() => grants.add(undefined as unknown as ExplicitGrant), /elección explícita/)
assert.throws(() => explicitGrant({ ...spec, sessionId: undefined as never }), /necesita la sesión/)
assert.throws(() => explicitGrant({ ...spec, fingerprint: 'corta' }), /incompleta/)
assert.deepEqual(grants.list(), [])

// An explicit session grant covers that exact run, in that session and folder, and nothing else.
const grant = grants.add(explicitGrant(spec))
assert.equal(grant.scope, 'session'); assert(Object.isFrozen(grant))
assert.equal(grants.matches(spec.signature, spec.fingerprint, context()), true)
for (const [label, matched] of [
  ['otra huella (el script, la configuración o las dependencias cambiaron)', grants.matches(spec.signature, fingerprint('b'), context())],
  ['otra firma (otro script o argumentos)', grants.matches('npm run build @ .', spec.fingerprint, context())],
  ['otra sesión', grants.matches(spec.signature, spec.fingerprint, context({ sessionId: 's2' }))],
  ['otra carpeta', grants.matches(spec.signature, spec.fingerprint, context({ folderId: 'f2' }))],
] as const) assert.equal(matched, false, label)
assert.equal(decidePowerShell('Automático', 'T', { granted: true }).decision, 'allow')
// The grant only moves T in Automático: no other mode, no other class.
for (const mode of ['Manual', 'Aceptar ediciones', 'Plan'] as const) assert.notEqual(decidePowerShell(mode, 'T', { granted: true }).decision, 'allow', mode)
for (const operation of ['I', 'G2', 'X', 'O', 'U'] as const) assert.equal(decidePowerShell('Automático', operation, { granted: true }).decision, 'ask', operation)
assert.equal(decidePowerShell('Automático', 'P', { granted: true }).decision, 'block')
// The listing shows what is granted, not what could replay it.
assert.deepEqual(Object.keys(grants.list()[0]!).sort(), ['createdAt', 'folderId', 'id', 'scope', 'signature'])

// A folder grant survives the session and is tied to the folder's identity: trusting the folder again (new identity) ends it on sight.
const folderGrant = grants.add(explicitGrant({ scope: 'folder', folderId: 'f9', identity: 'id-9', signature: 'npm run build @ .', fingerprint: fingerprint('c') }))
assert.equal(grants.matches('npm run build @ .', fingerprint('c'), context({ sessionId: 'otra', folderId: 'f9', identity: 'id-9' })), true)
grants.closeSession('otra'); assert.equal(grants.matches('npm run build @ .', fingerprint('c'), context({ folderId: 'f9', identity: 'id-9' })), true, 'Cerrar una sesión no toca las concesiones de carpeta')
assert.equal(grants.matches('npm run build @ .', fingerprint('c'), context({ folderId: 'f9', identity: 'id-nueva' })), false)
assert.equal(grants.matches('npm run build @ .', fingerprint('c'), context({ folderId: 'f9', identity: 'id-9' })), false, 'La identidad nueva la eliminó')
assert(!grants.list().some(item => item.id === folderGrant.id))

// Invalidation and revocation.
const fresh = () => { const store = executionGrants(); store.add(explicitGrant(spec)); store.add(explicitGrant({ scope: 'folder', folderId: 'f1', identity: 'id-1', signature: 'npm test test @ .', fingerprint: spec.fingerprint })); return store }
const exact = (store: ReturnType<typeof executionGrants>, sessionId = 's1') => store.matches(spec.signature, spec.fingerprint, context({ sessionId }))
let store = fresh(); store.closeSession('s1'); assert.equal(exact(store, 's1'), true, 'Sigue la concesión de carpeta'); assert.equal(store.list().length, 1)
store = fresh(); store.revokeFolder('f1'); assert.equal(exact(store), false); assert.deepEqual(store.list(), [])
store = fresh(); store.invalidateWorkspace('w1'); assert.equal(store.list().filter(item => item.scope === 'session').length, 0); assert.equal(store.list().length, 1, 'La invalidación del espacio retira lo de sus sesiones')
store = fresh(); assert.equal(store.revoke(store.list()[0]!.id), true); assert.equal(store.list().length, 1)
store = fresh(); store.clear(); assert.deepEqual(store.list(), [])
// The same run granted twice is one grant.
store = executionGrants(); store.add(explicitGrant(spec)); store.add(explicitGrant({ ...spec, fingerprint: fingerprint('d') })); assert.equal(store.list().length, 1)
assert.equal(store.matches(spec.signature, spec.fingerprint, context()), false, 'La concesión nueva reemplaza a la anterior'); assert.equal(store.matches(spec.signature, fingerprint('d'), context()), true)
console.log('Permisos 2.4: concesiones explícitas (solo por elección, coincidencia exacta, sesión y carpeta, invalidación y revocación) OK.')

// 2.8: the migration that adds the directory keeps the permissions saved before it, with the directory unknown.
{
  const profile = mkdtempSync(path.join(tmpdir(), 'cas-grants-'))
  let db = openDatabase(profile)
  db.exec("INSERT INTO local_folders (id, path, file_identity) VALUES ('f', 'C:/p', 'i')")
  db.exec('ALTER TABLE command_permissions DROP COLUMN cwd; PRAGMA user_version = 13')
  db.prepare('INSERT INTO command_permissions (id, folder_id, identity, signature, fingerprint, command, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('p', 'f', 'i', 's', fingerprint('a'), 'git branch x', 5)
  db.close(); db = openDatabase(profile)
  assert.deepEqual(sqliteGrantStore(db).all().map(({ id, command, cwd, scope }) => ({ id, command, cwd, scope })), [{ id: 'p', command: 'git branch x', cwd: undefined, scope: 'project' }])
  const saved = executionGrants(Date.now, () => sqliteGrantStore(db))
  assert.equal(saved.matches('s', fingerprint('a'), { sessionId: 'n', folder: { folderId: 'f', identity: 'i' } }), true)
  assert.equal(saved.revoke('p'), true); assert.equal(saved.matches('s', fingerprint('a'), { sessionId: 'n', folder: { folderId: 'f', identity: 'i' } }), false)
  assert.equal(sqliteGrantStore(db).all().length, 0)
  db.close(); rmSync(profile, { recursive: true, force: true })
}
console.log('Permisos 2.8: la migración conserva los permisos guardados y la revocación es inmediata OK.')
