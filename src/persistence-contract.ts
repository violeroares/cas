export interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

export type UiState = Record<string, unknown>
export type PersistenceRequest =
  | { action: 'load' }
  | { action: 'save'; changes: UiState }
  | { action: 'model'; id: string; enabled: boolean }
export interface PersistenceReply {
  state?: UiState
  enabledModels?: string[]
  error?: string
}
export type PersistenceBridge = (request: PersistenceRequest) => Promise<PersistenceReply>

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function modelIdentity(value: unknown): [string, string] | undefined {
  if (typeof value !== 'string' || value.length > 4096) return
  try {
    const parsed: unknown = JSON.parse(value)
    if (Array.isArray(parsed) && parsed.length === 2 && parsed.every(part => typeof part === 'string' && part.length > 0) &&
      JSON.stringify(parsed) === value) return [parsed[0], parsed[1]]
  } catch {}
}
