import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { endpointThinking } from './thinking'
import { endpointOutputLimit } from './output-limit'
import type { CatalogModel } from '../src/catalog-contract'
import type { Endpoint } from './repositories'
import { streamUsageFetch } from './endpoint-usage'

// Pi's OpenAI client needs a value even for a keyless endpoint. Strip the
// marker at the transport boundary so it never reaches the server.
const noCredential = 'cas-no-credential'
const transport: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  if (headers.get('authorization') === 'Bearer ' + noCredential) headers.delete('authorization')
  return fetch(input, { ...init, headers, redirect: 'error' })
}

export function registerChatEndpoint(runtime: ModelRuntime, endpoint: Endpoint, entry: CatalogModel, effort: string) {
  // Pi registers the real level; its map turns it into what the server is sent (`high` into `high`, `off` into `none`).
  const thinking = endpointThinking(entry.levels, effort)
  const api = openAICompletionsApi()
  const contextWindow = entry.effectiveContext ?? entry.context ?? 16_384
  const send = streamUsageFetch([endpoint.id, endpoint.url, endpoint.kind, entry.modelId], transport)
  runtime.registerProvider(endpoint.id, {
    name: endpoint.name, baseUrl: endpoint.url, api: 'openai-completions', apiKey: noCredential,
    streamSimple: (model, context, options) => api.streamSimple(model, context, { ...options, fetch: send }),
    models: [{
      id: entry.modelId, name: entry.name, input: entry.input?.includes('image') ? ['text', 'image'] : ['text'],
      // Operational bounds for Pi. Unknown limits remain unknown in the catalog.
      contextWindow,
      maxTokens: endpointOutputLimit(endpoint.kind, entry.output, contextWindow),
      cost: entry.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      reasoning: thinking.reasoning,
      thinkingLevelMap: thinking.map,
      compat: { supportsReasoningEffort: thinking.reasoning, supportsStore: false },
    }],
  })
  return { model: runtime.getModel(endpoint.id, entry.modelId), level: thinking.level }
}
