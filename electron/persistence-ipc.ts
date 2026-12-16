import type { Repositories } from './repositories'
import { cleanUi } from './ui-state'
import { modelIdentity, record, type PersistenceReply } from '../src/persistence-contract'

export function persistenceRequest(repo: Repositories, input: unknown): PersistenceReply {
  try {
    const request = record(input)
    if (request.action === 'load') return { state: repo.ui(), enabledModels: repo.enabledModels() }
    if (request.action === 'save' && request.changes && typeof request.changes === 'object' &&
      !Array.isArray(request.changes) && JSON.stringify(request.changes).length <= 32_000_000) {
      repo.saveUi(cleanUi(request.changes))
      return {}
    }
    if (request.action === 'model' && typeof request.id === 'string' && modelIdentity(request.id) && typeof request.enabled === 'boolean') {
      repo.setModel(request.id, request.enabled)
      return {}
    }
    return { error: 'Solicitud de persistencia inválida.' }
  } catch {
    return { error: 'No se pudo guardar o leer la configuración de CAS.' }
  }
}
