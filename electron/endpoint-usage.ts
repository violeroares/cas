/**
 * E5.1.8A. Pi asks every OpenAI-compatible endpoint for usage while streaming (`stream_options`) and has no way to find
 * out that a server refuses it. A request refused for that reason is sent once more without the option, and the fact is
 * remembered for that endpoint, address, kind and model while CAS runs. A refused request generated nothing and ran no tool.
 */
type Configuration = [endpoint: string, url: string, kind: string, model: string]
const refused = new Set<string>()
/** Bumped when an endpoint is edited, so a request in flight cannot restore what was just forgotten. */
const versions = new Map<string, number>()

export function forgetStreamUsage(endpoint: string) {
  versions.set(endpoint, (versions.get(endpoint) ?? 0) + 1)
  for (const key of refused) if ((JSON.parse(key) as Configuration)[0] === endpoint) refused.delete(key)
}

const option = /stream_options|include_usage/
const refusal = /(unknown|unrecogni[sz]ed|unsupported|not supported|not permitted|not allowed|extra|unexpected|invalid)/i

/** Specific evidence: the error itself names the option. A server that merely echoes the request is not evidence. */
function refusesOption(text: string): boolean {
  let body: unknown
  try { body = JSON.parse(text) } catch { body = text }
  const visit = (value: unknown, depth: number): boolean => {
    if (depth > 4) return false
    if (typeof value === 'string') return option.test(value) && refusal.test(value) && !/["']messages["']/.test(value) && value.length < 600
    if (Array.isArray(value)) return value.some(item => visit(item, depth + 1))
    if (!value || typeof value !== 'object') return false
    const fields = value as Record<string, unknown>
    // Structured errors name the field apart from the reason.
    const where = [fields.param, ...(Array.isArray(fields.loc) ? fields.loc : [])]
    if (where.some(item => typeof item === 'string' && option.test(item))) return true
    return ['error', 'errors', 'detail', 'message', 'msg'].some(key => visit(fields[key], depth + 1))
  }
  return visit(body, 0)
}

export function streamUsageFetch(configuration: Configuration, send: typeof fetch): typeof fetch {
  const key = JSON.stringify(configuration), endpoint = configuration[0]
  return async (input, init) => {
    if (typeof init?.body !== 'string' || !init.body.includes('"stream_options"')) return send(input, init)
    const { stream_options: _options, ...plain } = JSON.parse(init.body) as Record<string, unknown>
    if (_options === undefined) return send(input, init)
    const without = { ...init, body: JSON.stringify(plain) }
    if (refused.has(key)) return send(input, without)
    const version = versions.get(endpoint) ?? 0
    const response = await send(input, init)
    if (response.status !== 400 && response.status !== 422 || init.signal?.aborted) return response
    const text = await response.clone().text().catch(() => '')
    if (init.signal?.aborted || !refusesOption(text.slice(0, 20_000))) return response
    const second = await send(input, without)
    if (second.ok && (versions.get(endpoint) ?? 0) === version) refused.add(key)
    return second
  }
}
