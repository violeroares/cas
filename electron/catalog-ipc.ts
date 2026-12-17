import type { CatalogRequest } from '../src/catalog-contract'

export function validCatalogRequest(value: unknown): value is CatalogRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const r = value as Record<string, unknown>
  const only = (...keys: string[]) => Object.keys(r).every(key => key === 'action' || keys.includes(key)) && Object.hasOwn(r, 'action')
  const str = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max
  const id = str(r.id, 128)
  switch (r.action) {
    case 'snapshot': case 'status': case 'refresh': case 'cancel': case 'openAuth': return only()
    case 'enable': return only('id', 'enabled') && id && typeof r.enabled === 'boolean'
    case 'login': return only('id', 'method') && id && (r.method === 'api_key' || r.method === 'oauth')
    case 'logout': case 'remove': case 'check': return only('id') && id
    case 'endpoint': return only('id', 'url', 'name', 'kind') && (r.id === undefined || id) && str(r.url, 2048) && str(r.name, 100) &&
      (r.kind === 'ollama' || r.kind === 'lm-studio' || r.kind === 'compatible')
    case 'answer': return only('prompt', 'value') && Number.isSafeInteger(r.prompt) && str(r.value, 8192)
    default: return false
  }
}
