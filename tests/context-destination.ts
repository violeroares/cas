import assert from 'node:assert/strict'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'
import { contextDestination } from '../electron/context-destination'

const model = getBuiltinModels('anthropic')[0]
assert(model)
const manager = SessionManager.inMemory(process.cwd())
let active = true, trusted = true
const scope = (folderId: string) => ({ root: { folderId, path: folderId, identity: folderId, revision: 1 }, async verify() { if (!trusted) throw new Error('revocada') } })
const guard = contextDestination([scope('a'), scope('b')], manager.getSessionId(), () => { if (!active) throw new Error('cerrada') })
await assert.rejects(guard.assertDestination(model), /no está autorizado/)
await guard.authorizeSend(manager, model)
manager.appendMessage({ role: 'user', content: 'fixture', timestamp: Date.now() })
let sends = 0
const dispatch = guard.guardStream(() => ++sends)
assert.equal(await dispatch(model), 1)
await guard.assertDestination({ ...model, id: 'another-model' })
const other = { ...model, baseUrl: 'https://other.example.invalid' }
await assert.rejects(dispatch(other), /no está autorizado/)
assert.equal(sends, 1)
await assert.rejects(guard.authorizeSend(manager, other), /otro destino/)
await assert.rejects(guard.assertDestination(model), /no está autorizado/)
await guard.authorizeSend(manager, model)
guard.finishSend()
await assert.rejects(guard.assertDestination(model), /no está autorizado/)
const reduced = contextDestination([scope('a')], manager.getSessionId(), () => {})
await assert.rejects(reduced.authorizeSend(manager, model), /fuera de la selección/)
const expanded = contextDestination([scope('a'), scope('b'), scope('c')], manager.getSessionId(), () => {})
await expanded.authorizeSend(manager, model)
await assert.rejects(guard.authorizeSend(SessionManager.inMemory(process.cwd()), model), /sesión no válidos/)
await guard.authorizeSend(manager, model).then(() => assert.fail('La raíz adicional del historial requiere autorización vigente'), () => {})
trusted = false
await assert.rejects(expanded.assertDestination(model), /revocada/)
trusted = true
active = false
await assert.rejects(guard.authorizeSend(manager, model), /cerrada/)
const unmarked = SessionManager.inMemory(process.cwd())
unmarked.appendMessage({ role: 'user', content: 'unmarked', timestamp: Date.now() })
await assert.rejects(contextDestination([scope('a')], unmarked.getSessionId(), () => {}).authorizeSend(unmarked, model), /destino del contexto anterior/)
const fresh = SessionManager.inMemory(process.cwd())
const newGuard = contextDestination([scope('a')], fresh.getSessionId(), () => {})
await newGuard.authorizeSend(fresh, other)
await newGuard.assertDestination(other)
console.log('E3.6: autorización explícita de envío, destino, alcance, historial, revocación y sesión OK (sin inferencia).')
