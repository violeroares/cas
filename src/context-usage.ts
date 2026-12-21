/** E5.1.8A. What Main knows about the context of a session, and the figures the panel shows from it. */
export interface ContextSnapshot {
  /** Catalog id of the model the occupancy was measured with. */
  model: string
  /** Tokens in the active context; absent when Pi does not know them (right after a compaction). */
  tokens?: number
  /** False only when the provider reported this figure and nothing was added afterwards. */
  estimated: boolean
  /** Pi's estimate of each part, used only to divide the total. */
  parts?: { messages: number; system: number; tools: number }
}
/** `observed`: reported by the server when it last had the model loaded. `served`: what the server says it serves the model with. */
export interface ContextCapacity { tokens?: number; theoretical: boolean; observed?: boolean; served?: boolean }
export type ContextPart = keyof NonNullable<ContextSnapshot['parts']>
export interface ContextFigures {
  capacity?: number
  /** The capacity is the model's maximum, not the one it is really running with. */
  theoretical: boolean
  observed?: boolean
  served?: boolean
  used?: number
  usedApproximate: boolean
  /** Percentage and free space depend on an estimate or on a theoretical capacity. */
  approximate: boolean
  percent?: number
  /** The same before rounding the occupancy, to tell a tiny share from none. */
  exactPercent?: number
  free?: number
  /** Proportional shares of the total: always estimates. */
  categories?: Record<ContextPart, { tokens: number; percent?: number; exactPercent?: number; width: number }>
}

/** OpenRouter's routers choose the model that answers, so the window they declare is only an upper bound. Recognised
 *  by its identifiers (its own `openrouter/` namespace, `auto`, a `-router` suffix): the catalog has no field for it. */
const routed = (provider: string, modelId = '') => provider === 'openrouter' && (modelId === 'auto' || modelId.startsWith('openrouter/') || modelId.endsWith('-router'))

/** Only the catalog says a capacity: never the bound CAS gives Pi to operate with a model that declares none. */
export function contextCapacity(model?: { provider: string; modelId?: string; context?: number; effectiveContext?: number; effectiveContextSource?: 'observed' | 'served' }): ContextCapacity {
  const tokens = model?.effectiveContext ?? model?.context
  // An endpoint that does not say what it loaded only tells the maximum of the model.
  const endpoint = !!model?.provider.startsWith('cas-')
  return { tokens, theoretical: !!tokens && !model!.effectiveContext && (endpoint || routed(model!.provider, model!.modelId)), ...(endpoint && model!.effectiveContext ? model!.effectiveContextSource === 'served' ? { served: true } : { observed: true } : {}) }
}

/** Whole units that add up exactly to `total`, in proportion to `weights`. */
function share(total: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0)
  const exact = weights.map(weight => sum ? total * weight / sum : 0)
  const result = exact.map(Math.floor)
  const order = exact.map((value, index) => [value - result[index]!, index] as const).sort((a, b) => b[0] - a[0])
  for (let left = total - result.reduce((a, b) => a + b, 0), i = 0; sum && left > 0; left--, i++) result[order[i]![1]]!++
  return result
}

/** One decimal; something that is there but rounds to nothing is shown as «<0.1%», never as zero. */
export function percentText(rounded: number, exact: number) {
  const text = rounded.toFixed(1)
  if (text !== '0.0' || !(exact > 0)) return text + '%'
  return exact.toFixed(1) === '0.0' ? '<0.1%' : exact.toFixed(1) + '%'
}

const UNIT = 100
export function contextFigures(snapshot: ContextSnapshot | undefined, model: string, capacity: ContextCapacity): ContextFigures {
  const base = { capacity: capacity.tokens, theoretical: capacity.theoretical, ...(capacity.observed ? { observed: true } : {}), ...(capacity.served ? { served: true } : {}) }
  // A measurement taken with another model says nothing about this one.
  if (snapshot?.model !== model || snapshot.tokens === undefined) return { ...base, usedApproximate: false, approximate: false }
  const units = Math.round(snapshot.tokens / UNIT), used = units * UNIT
  const approximate = snapshot.estimated || capacity.theoretical
  const tenths = capacity.tokens ? Math.round(used / capacity.tokens * 1000) : undefined
  const exactPercent = capacity.tokens ? snapshot.tokens / capacity.tokens * 100 : undefined
  let categories: ContextFigures['categories']
  const names: ContextPart[] = ['messages', 'system', 'tools']
  if (snapshot.parts && names.some(name => snapshot.parts![name] > 0)) {
    const tokens = share(units, names.map(name => snapshot.parts![name])).map(value => value * UNIT)
    const percents = tenths === undefined ? undefined : share(tenths, tokens)
    const scale = capacity.tokens ? Math.max(capacity.tokens, used) : 0
    const sum = names.reduce((total, name) => total + snapshot.parts![name], 0)
    categories = Object.fromEntries(names.map((name, i) => [name, { tokens: tokens[i]!, ...(percents ? { percent: percents[i]! / 10, exactPercent: exactPercent! * snapshot.parts![name] / sum } : {}),
      width: scale ? tokens[i]! / scale * 100 : 0 }])) as NonNullable<ContextFigures['categories']>
  }
  return { ...base, used, usedApproximate: snapshot.estimated, approximate, categories,
    ...(tenths === undefined ? {} : { percent: tenths / 10, exactPercent, free: Math.max(0, capacity.tokens! - used) }) }
}
