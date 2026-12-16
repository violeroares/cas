import type { PersistenceBridge } from './persistence-contract'
import { useSyncExternalStore } from 'react'
import type { Catalog, CatalogBridge, CatalogReply, CatalogRequest } from './catalog-contract'

const desktop = (window as Window & { desktop?: {
  persist: PersistenceBridge
  catalog: CatalogBridge
  onCatalog: (listener: (reply: CatalogReply) => void) => () => void
} }).desktop
let catalog: Catalog = { models: [], providers: [] }
let enabled = new Set<string>()
let state: CatalogReply & { enabled: ReadonlySet<string> } = { catalog, enabled }
const listeners = new Set<() => void>()
function receive(reply: CatalogReply) {
  if (reply.catalog) catalog = reply.catalog
  state = { ...state, ...reply, catalog, enabled }
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useCatalog() { return useSyncExternalStore(subscribe, () => state) }
export const selectableModels = () => catalog.models.filter(m => m.available && enabled.has(m.id))
export const providerLabel = (id: string) => catalog.providers.find(p => p.id === id)?.name ?? id
export const catalogModel = (id: string) => catalog.models.find(m => m.id === id)
export function modelEffort(model: Catalog['models'][number] | undefined, ...preferences: (string | undefined)[]) {
  const levels = model && model.reasoning !== false && model.levels.length > 1 ? model.levels : []
  return [...preferences, model?.defaultEffort].find(level => level !== undefined && levels.includes(level)) ?? levels[0] ?? ''
}
export const modelLabel = (id: string) => {
  const model = catalogModel(id)
  if (!model) return id ? 'Modelo no disponible' : 'Seleccionar modelo'
  return model.available && enabled.has(id) ? model.name : model.name + ' · No disponible'
}
export function initEnabledModels(ids: string[]) {
  enabled = new Set(ids)
  receive({})
}
let modelWrites = Promise.resolve()
export const flushModelSettings = () => modelWrites
export function enableModel(id: string, value: boolean) {
  modelWrites = modelWrites.then(async () => {
    try {
      const result = await desktop?.persist({ action: 'model', id, enabled: value })
      if (!result || result.error) throw new Error('Save failed')
      enabled = new Set(enabled)
      if (value) enabled.add(id)
      else enabled.delete(id)
      receive({ error: undefined })
    } catch {
      receive({ error: 'No se pudo guardar la selección del modelo.' })
    }
  })
}
export async function catalogRequest(request: CatalogRequest) {
  let reply: CatalogReply
  try { reply = await desktop?.catalog(request) ?? { error: 'Abrí CAS en Electron para configurar Pi.' } }
  catch { reply = { error: 'No se pudo comunicar con Pi.' } }
  if (request.action === 'status' || request.action === 'cancel') receive(reply)
  else receive({ error: undefined, ...reply })
  return reply
}
if (desktop) {
  desktop.onCatalog(receive)
  void catalogRequest({ action: 'snapshot' })
}
