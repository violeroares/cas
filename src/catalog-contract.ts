export interface CatalogModel {
  id: string
  modelId: string
  provider: string
  name: string
  api: string
  source: string
  available: boolean
  retired: boolean
  context?: number
  effectiveContext?: number
  /** Where `effectiveContext` comes from: `observed` is what the server reported with the model loaded; `served` is what the server says it serves the model with. */
  effectiveContextSource?: 'observed' | 'served'
  output?: number
  input?: string[]
  outputModes?: string[]
  reasoning?: boolean
  modelTools?: boolean
  tools?: boolean
  streaming?: boolean
  cache?: boolean
  cost?: { input: number; output: number; cacheRead: number; cacheWrite: number }
  levels: string[]
  defaultEffort?: string
}

export interface CatalogProvider {
  id: string
  name: string
  enabled: boolean
  configured: boolean
  authenticated: boolean
  available: boolean
  oauth: boolean
  subscription: boolean
  apiKey: boolean
  custom?: string
  kind?: 'ollama' | 'lm-studio' | 'compatible'
  method?: 'api_key' | 'oauth'
  error?: string
}

export interface Catalog {
  providers: CatalogProvider[]
  models: CatalogModel[]
}

export interface LoginView {
  active?: boolean
  prompt?: { id: number; message: string; type: string; placeholder?: string; options?: readonly { id: string; label: string }[] }
  message?: string
  canOpen?: boolean
  deviceCode?: string
}

export type CatalogRequest =
  | { action: 'snapshot' | 'status' | 'refresh' | 'cancel' | 'openAuth' }
  | { action: 'enable'; id: string; enabled: boolean }
  | { action: 'login'; id: string; method: 'api_key' | 'oauth' }
  | { action: 'logout' | 'remove' | 'check'; id: string }
  | { action: 'endpoint'; id?: string; name: string; url: string; kind: 'ollama' | 'lm-studio' | 'compatible' }
  | { action: 'answer'; prompt: number; value: string }

export type CatalogReply = { catalog?: Catalog; login?: LoginView; error?: string }
export type CatalogBridge = (request: CatalogRequest) => Promise<CatalogReply>
