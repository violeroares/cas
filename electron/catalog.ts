import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { clampThinkingLevel, getSupportedThinkingLevels } from '@earendil-works/pi-ai/models'
import { defaultThinking } from './thinking'
import type { AuthInteraction, CredentialStore, ModelThinkingLevel } from '@earendil-works/pi-ai'
import { app, shell } from 'electron'
import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { registerChatEndpoint } from './chat-endpoint'
import { forgetStreamUsage } from './endpoint-usage'
import { modelIdentity } from '../src/persistence-contract'
import { encryptedCredentials } from './credentials'
import type { Repositories, Endpoint } from './repositories'
import type { Catalog, CatalogModel, CatalogReply, CatalogRequest, LoginView } from '../src/catalog-contract'

type ActiveLogin = { controller: AbortController; view: LoginView; url?: string; answer?: (value: string) => void; completion?: Promise<void> }
let login: ActiveLogin | undefined
let promptId = 0

function startLogin(run: (interaction: AuthInteraction) => Promise<unknown>, done: (reply: CatalogReply) => void) {
  if (login) throw new Error('Login already in progress')
  const controller = new AbortController()
  const active: ActiveLogin = { controller, view: { active: true } }
  login = active
  const signal = controller.signal
  const timeout = setTimeout(() => controller.abort(), 10 * 60_000)
  active.completion = run({
    signal,
    prompt: request => new Promise((resolve, reject) => {
      const prompt = { id: ++promptId, message: request.message, type: request.type,
        ...(request.type === 'select' ? { options: request.options.map(({ id, label }) => ({ id, label })) }
          : { placeholder: request.placeholder }) }
      const cancellation = request.signal ? AbortSignal.any([signal, request.signal]) : signal
      if (cancellation.aborted) { reject(cancellation.reason); return }
      const clear = () => {
        cancellation.removeEventListener('abort', cancel)
        if (active.view.prompt?.id === prompt.id) {
          delete active.view.prompt
          delete active.answer
        }
      }
      const cancel = () => { clear(); reject(cancellation.reason) }
      cancellation.addEventListener('abort', cancel, { once: true })
      active.view.prompt = prompt
      active.answer = value => { clear(); resolve(value) }
    }),
    notify: event => {
      if (event.type === 'auth_url' || event.type === 'device_code') {
        const url = new URL(event.type === 'auth_url' ? event.url : event.verificationUri)
        if (url.protocol === 'https:' && !url.username && !url.password) {
          active.url = url.href
          active.view.canOpen = true
        }
        if (event.type === 'device_code') active.view.deviceCode = event.userCode
      }
    },
  }).then(() => {}, () => done({ error: signal.aborted ? 'Autenticación cancelada.' : 'No se pudo completar la autenticación.' }))
    .finally(() => { clearTimeout(timeout); login = undefined; done({ login: {} }) })
}
export function cancelCatalogLogin() {
  const active = login
  active?.controller.abort()
  return active?.completion
}

function endpointUrl(value: string) {
  const url = new URL(value)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!((url.protocol === 'http:' && loopback) || url.protocol === 'https:') ||
      url.username || url.password || url.hash || url.search) throw new Error('Invalid URL')
  return url.href.replace(/\/+$/, '')
}

const positive = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
/** What an OpenAI-compatible server may say about the loaded capacity: vLLM and llama.cpp do, under these names. */
const listedContext = (entry: any) => positive(entry?.max_model_len) ?? positive(entry?.meta?.n_ctx)
const lmStudioEntry = (entries: unknown, modelId: string): Record<string, any> | undefined => (Array.isArray(entries) ? entries : [])
  .find((m: any) => m && typeof m === 'object' && (m.key === modelId ||
    (Array.isArray(m.loaded_instances) && m.loaded_instances.some((instance: any) => instance?.id === modelId))))
function lmStudioContext(entry: Record<string, any>, modelId: string) {
  const loaded = Array.isArray(entry.loaded_instances) ? entry.loaded_instances : []
  const instance = loaded.find((i: any) => i?.id === modelId) ?? (loaded.length === 1 ? loaded[0] : undefined)
  return positive(instance?.config?.context_length)
}
const ollamaContext = (active: any, modelId: string) =>
  positive(Array.isArray(active?.models) ? active.models.find((m: any) => m?.name === modelId)?.context_length : undefined)

async function endpointClient(endpoint: Endpoint, credentials: CredentialStore) {
  const stored = await credentials.read(endpoint.id)
  const headers = stored?.type === 'api_key' && stored.key ? { Authorization: 'Bearer ' + stored.key } : undefined
  const signal = AbortSignal.timeout(9000)
  const get = async (url: string, body?: object) => {
    const response = await fetch(url, {
      headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, signal, redirect: 'error',
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) throw new Error('Catalog request failed')
    return response.json()
  }
  return { get, signal, root: endpoint.url.replace(/\/v1$/i, '') }
}

/** E5.1.8A: one question about one model, asked when a run shows that it is loaded. */
async function loadedContext(endpoint: Endpoint, credentials: CredentialStore, modelId: string) {
  const { get, root } = await endpointClient(endpoint, credentials)
  if (endpoint.kind === 'ollama') return ollamaContext(await get(root + '/api/ps'), modelId)
  if (endpoint.kind === 'lm-studio') {
    const entry = lmStudioEntry((await get(root + '/api/v1/models'))?.models, modelId)
    return entry && lmStudioContext(entry, modelId)
  }
  const data = await get(endpoint.url + '/models')
  return listedContext(Array.isArray(data?.data) ? data.data.find((m: any) => m?.id === modelId) : undefined)
}

async function discover(endpoint: Endpoint, credentials: CredentialStore): Promise<CatalogModel[]> {
  const { get, signal, root } = await endpointClient(endpoint, credentials)
  const data = await get(endpoint.url + '/models')
  if (!Array.isArray(data?.data) || data.data.length > 20000) throw new Error('Invalid model list')
  const models: CatalogModel[] = data.data.flatMap((entry: { id?: unknown; name?: unknown } | null) => {
    if (typeof entry?.id !== 'string' || !entry.id || entry.id.length > 512) return []
    return [{
      id: JSON.stringify([endpoint.id, entry.id]), modelId: entry.id, provider: endpoint.id,
      name: typeof entry.name === 'string' ? entry.name.slice(0, 512) : entry.id,
      api: 'openai-completions', source: 'Endpoint /models', available: true, retired: false, levels: [],
      effectiveContext: listedContext(entry),
    }]
  })
  if (endpoint.kind === 'lm-studio') {
    const native = await get(root + '/api/v1/models').catch(() => undefined)
    for (const model of models) {
      const entry = lmStudioEntry(native?.models, model.modelId)
      if (!entry) continue
      if (entry.type === 'embedding') { model.available = false; continue }
      model.context = positive(entry.max_context_length)
      model.effectiveContext = lmStudioContext(entry, model.modelId)
      if (typeof entry.display_name === 'string') model.name = entry.display_name.slice(0, 512)
      if (typeof entry.capabilities?.vision === 'boolean') model.input = entry.capabilities.vision ? ['text', 'image'] : ['text']
      if (typeof entry.capabilities?.trained_for_tool_use === 'boolean') model.modelTools = entry.capabilities.trained_for_tool_use
      if (Array.isArray(entry.capabilities?.reasoning?.allowed_options)) model.reasoning = true
      model.source += ' + LM Studio /api/v1/models'
    }
  }
  if (endpoint.kind === 'ollama') {
    const active = await get(root + '/api/ps').catch(() => undefined)
    // E5.1.8B: what Ollama itself recommends for its models. It is experimental and may be missing: then nothing is known from it.
    const recommended = new Map<string, number>()
    const recommendations = await get(root + '/api/experimental/model-recommendations').catch(() => undefined)
    for (const item of Array.isArray(recommendations?.recommendations) ? recommendations.recommendations : []) {
      const limit = positive(item?.max_output_tokens)
      if (typeof item?.model === 'string' && limit) recommended.set(item.model, limit)
    }
    for (let i = 0; i < models.length && !signal.aborted; i += 6) {
      await Promise.all(models.slice(i, i + 6).map(async model => {
        const details = await get(root + '/api/show', { model: model.modelId }).catch(() => undefined)
        model.effectiveContext = ollamaContext(active, model.modelId)
        if (model.effectiveContext) model.effectiveContextSource = 'observed'
        const limit = recommended.get(model.modelId)
        if (limit) model.output = limit
        if (!details) return
        const served = positive(details.serving_context_length)
        if (!model.effectiveContext && served) { model.effectiveContext = served; model.effectiveContextSource = 'served' }
        const architecture = details.model_info?.['general.architecture']
        if (typeof architecture === 'string') model.context = positive(details.model_info[architecture + '.context_length'])
        if (Array.isArray(details.capabilities)) {
          if (!details.capabilities.includes('completion')) model.available = false
          model.input = details.capabilities.includes('vision') ? ['text', 'image'] : ['text']
          model.modelTools = details.capabilities.includes('tools')
          model.reasoning = details.capabilities.includes('thinking')
        }
        const effortValue = (value: unknown) =>
          typeof value === 'boolean' ? (value ? 'on' : 'off') : typeof value === 'string' && value.trim() ? value : undefined
        if (Array.isArray(details.thinking?.values)) {
          const levels = details.thinking.values.map(effortValue).filter((value: unknown): value is string => typeof value === 'string')
          model.levels = [...new Set<string>(levels)]
          model.defaultEffort = effortValue(details.thinking.default)
          if (model.levels.length) model.reasoning = model.levels.some(level => level !== 'off')
        }
        model.source += ' + Ollama /api/show'
      }))
    }
  }
  return models.filter(m => m.available)

}

// Pi resolves credentials first. These official no-inference endpoints verify providers
// whose native Pi availability check establishes only that a key is configured.
const keyChecks = new Map<string, { url: string; headers: (key: string) => Record<string, string> }>([
  ['anthropic', { url: 'https://api.anthropic.com/v1/models?limit=1', headers: key => ({
    'x-api-key': key, 'anthropic-version': '2026-10-21',
  }) }],
  ['openai', { url: 'https://api.openai.com/v1/models', headers: key => ({ Authorization: 'Bearer ' + key }) }],
  ['google', { url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', headers: key => ({ 'x-goog-api-key': key }) }],
  ['deepseek', { url: 'https://api.deepseek.com/models', headers: key => ({ Authorization: 'Bearer ' + key }) }],
])

export async function createCatalog(send: (reply: CatalogReply) => void, repo: Repositories, sharedCredentials?: CredentialStore) {
  // Pi's OAuth callback host is configurable. CAS is a local desktop host and always binds loopback.
  process.env.PI_OAUTH_CALLBACK_HOST = '127.0.0.1'
  const dir = path.join(app.getPath('userData'), 'pi-cas-v1')
  await mkdir(dir, { recursive: true })
  let settings = repo.catalog()
  const credentials = sharedCredentials ?? encryptedCredentials(path.join(dir, 'credentials.bin'))
  await credentials.list()
  const runtime = await ModelRuntime.create({
    credentials, refreshOnCreate: false, modelsPath: path.join(dir, 'pi-models-config.json'), modelsStorePath: path.join(dir, 'pi-models.json'),
  })
  const failures = new Set<string>()
  const checked = new Map<string, boolean>()
  const rejected = new Set<string>()
  const verify = async (id: string) => {
    const signal = AbortSignal.timeout(8000)
    checked.delete(id)
    rejected.delete(id)
    try {
      const auth = await runtime.getAuth(id, { signal })
      if (!auth) { rejected.add(id); return }
      if (runtime.isUsingOAuth(id)) { checked.set(id, true); return }
      const check = keyChecks.get(id)
      if (!check || !auth.auth.apiKey) return
      const response = await fetch(check.url, { headers: check.headers(auth.auth.apiKey), signal, redirect: 'error' })
      await response.body?.cancel()
      checked.set(id, response.ok)
      if (!response.ok) rejected.add(id)
    } catch {
      rejected.add(id)
    }
  }
  // E5.1.8A: the loaded capacity of an endpoint model is remembered only while CAS is open, never stored. Every query
  // takes a number when it is asked: an answer older than the one already held, or than the configuration, is ignored.
  let asked = 0
  const observed = new Map<string, { value: number; at: number; source: 'observed' | 'served' }>()
  const reset = new Map<string, number>()
  const observe = (model: string, provider: string, value: number | undefined, at: number, source: 'observed' | 'served' = 'observed') => {
    const known = observed.get(model)
    if (!value || at < (reset.get(provider) ?? 0) || (known && at < known.at)) return false
    // What the server says it serves the model with is where it starts: it never replaces what the server reported with the model loaded.
    if (source === 'served' && known?.source === 'observed') return false
    observed.set(model, { value, at, source })
    return known?.value !== value || known.source !== source
  }
  const forget = (provider: string) => {
    reset.set(provider, ++asked)
    for (const id of observed.keys()) if (modelIdentity(id)?.[0] === provider) observed.delete(id)
  }
  const withObserved = (model: CatalogModel): CatalogModel =>
    model.provider.startsWith('cas-') ? { ...model, effectiveContext: observed.get(model.id)?.value, effectiveContextSource: observed.get(model.id)?.source } : model
  let cached = new Map(settings.models.map(({ effectiveContext: _, ...model }) => [model.id, { ...model, available: false } as CatalogModel]))
  let chain = Promise.resolve()
  const enqueue = <T>(fn: () => Promise<T>) => {
    const work = chain.then(fn)
    chain = work.then(() => {}, () => {})
    return work
  }
  const enabled = (id: string) => !settings.disabled.includes(id)
  const refresh = async (id?: string, force = false) => {
    const stored = new Set((await credentials.list()).map(p => p.providerId))
    const ids = runtime.getProviders().filter(p => !p.id.startsWith('cas-')).map(p => p.id).filter(p => enabled(p) && (!id || id === p) && stored.has(p))
    if (ids.length) {
      await Promise.all(ids.filter(p => keyChecks.has(p) || runtime.isUsingOAuth(p)).map(verify))
      const result = await runtime.refresh({ providers: ids, allowNetwork: true, force, signal: AbortSignal.timeout(18000) })
      for (const p of ids) {
        const failed = result.aborted || result.errors.has(p)
        if (failed) failures.add(p)
        else failures.delete(p)
      }
    }
    await Promise.all(settings.endpoints.filter(p => enabled(p.id) && (!id || id === p.id)).map(async p => {
      try {
        const at = ++asked
        const models = await discover(p, credentials)
        for (const model of models) {
          observe(model.id, model.provider, model.effectiveContext, at, model.effectiveContextSource)
          delete model.effectiveContext
          delete model.effectiveContextSource
        }
        for (const model of cached.values()) if (model.provider === p.id) cached.set(model.id, { ...model, retired: true, available: false })
        for (const model of models) cached.set(model.id, model)
        checked.set(p.id, true)
        failures.delete(p.id)
      } catch {
        checked.set(p.id, false)
        failures.add(p.id)
      }
    }))
  }
  const snapshot = async (): Promise<Catalog> => {
    const stored = new Map((await credentials.list()).map(p => [p.providerId, p.type]))
    const available = new Set(runtime.getAvailableSnapshot().map(m => JSON.stringify([m.provider, m.id])))
    const providers: Catalog['providers'] = runtime.getProviders().filter(p => !p.id.startsWith('cas-')).map(p => {
      const configured = stored.has(p.id)
      return {
        id: p.id, name: p.name, enabled: enabled(p.id), configured, method: stored.get(p.id),
        authenticated: checked.get(p.id) ?? false,
        available: configured && enabled(p.id) && !failures.has(p.id) && !rejected.has(p.id) &&
          runtime.getModels(p.id).some(m => available.has(JSON.stringify([p.id, m.id]))),
        oauth: !!p.auth.oauth, subscription: !!p.auth.oauth?.isSubscription, apiKey: !!p.auth.apiKey?.login,
        error: failures.has(p.id) ? 'Falló la actualización del catálogo.' : undefined,
      }
    })
    providers.push(...settings.endpoints.map(p => ({
      id: p.id, name: p.name, custom: p.url, kind: p.kind, method: stored.get(p.id), enabled: enabled(p.id), configured: true,
      authenticated: stored.has(p.id) && checked.get(p.id) === true,
      available: enabled(p.id) && checked.get(p.id) === true, oauth: false, subscription: false, apiKey: true,
      error: failures.has(p.id) ? 'El endpoint no respondió con un catálogo válido.' : undefined,
    })))
    const statuses = new Map(providers.map(p => [p.id, p]))
    const models = new Map<string, CatalogModel>()
    for (const m of runtime.getModels()) {
      if (m.provider.startsWith('cas-')) continue
      const id = JSON.stringify([m.provider, m.id])
      models.set(id, {
        id, modelId: m.id, provider: m.provider, name: m.name, api: m.api, source: 'Pi',
        available: available.has(id) && !!statuses.get(m.provider)?.available, retired: false,
        context: m.contextWindow > 0 ? m.contextWindow : undefined,
        output: m.maxTokens > 0 ? m.maxTokens : undefined, input: [...m.input], outputModes: ['text'], reasoning: m.reasoning,
        cache: m.promptCache ? true : undefined, streaming: true, cost: m.cost,
        levels: getSupportedThinkingLevels(m),
        // Pi's own default level, moved to one this model supports (only where there is a choice).
        defaultEffort: m.reasoning && getSupportedThinkingLevels(m).length > 1 ? defaultThinking(m) : undefined,
      })
    }
    for (const m of cached.values()) {
      if (models.has(m.id)) continue
      const endpoint = settings.endpoints.some(p => p.id === m.provider)
      const retired = m.retired || (!endpoint && !failures.has(m.provider))
      models.set(m.id, { ...m, retired, available: endpoint && !retired && !!statuses.get(m.provider)?.available })
    }
    cached = new Map([...models].filter(([, m]) => m.provider.startsWith('cas-')))
    const persisted = [...cached.values()].map(m => ({ ...m, available: false }))
    if (JSON.stringify(persisted) !== JSON.stringify(settings.models)) {
      repo.cache(persisted)
      settings.models = persisted
    }
    return { providers, models: [...models.values()].map(withObserved) }
  }

  let closing = false
  const report = async () => send({ catalog: await snapshot() })
  const background = () => void enqueue(async () => { if (!closing) { await refresh(); await report() } })
    .catch(() => send({ error: 'No se pudo actualizar el catálogo de Pi.' }))
  const timer = setInterval(background, 30 * 60_000)
  timer.unref()
  background()

  const request = async (req: CatalogRequest): Promise<CatalogReply> => {
    if (closing) throw new Error('Catalog is closing')
    if (req.action === 'status') return { login: login?.view ?? {} }
    if (req.action === 'cancel') { cancelCatalogLogin(); return {} }
    if (req.action === 'answer') {
      const prompt = login?.view.prompt
      if (!prompt || prompt.id !== req.prompt || !login?.answer || !req.value.trim() ||
          (prompt.options && !prompt.options.some(option => option.id === req.value))) throw new Error('Invalid prompt')
      login.answer(req.value)
      return {}
    }
    if (req.action === 'openAuth') {
      if (login?.url) await shell.openExternal(login.url)
      return {}
    }
    return enqueue(async () => {
      if (closing) throw new Error('Catalog is closing')
      const id = 'id' in req ? req.id : undefined
      const endpoint = settings.endpoints.find(p => p.id === id)
      const provider = id ? runtime.getProvider(id) : undefined
      if (id && !endpoint && !provider) throw new Error('Unknown provider')
      switch (req.action) {
        case 'login':
          if (!enabled(req.id) || (req.method === 'oauth' ? !provider?.auth.oauth : !endpoint && !provider?.auth.apiKey?.login)) throw new Error('Unsupported method')
          startLogin(async interaction => {
            if (endpoint) {
              const key = await interaction.prompt({ type: 'secret', message: 'Clave de API' })
              await credentials.modify(req.id, async () => ({ type: 'api_key', key }), { signal: interaction.signal })
              forget(req.id)
            } else {
              await runtime.login(req.id, req.method, interaction)
            }
            interaction.signal?.throwIfAborted()
            await enqueue(async () => { if (!closing) { await refresh(req.id, true); await report() } })
          }, send)
          break
        case 'logout':
          if (login) throw new Error('Login in progress')
          if (endpoint) { await credentials.delete(req.id); forget(req.id) }
          else await runtime.logout(req.id)
          checked.delete(req.id)
          rejected.delete(req.id)
          failures.delete(req.id)
          if (endpoint) await refresh(req.id, true)
          break
        case 'check':
          await refresh(req.id, true)
          break
        case 'enable':
          repo.setProvider(req.id, req.enabled)
          settings = repo.catalog()
          if (req.enabled) await refresh(req.id)
          break
        case 'remove':
          if (!endpoint || login) throw new Error('Cannot remove provider')
          await credentials.delete(req.id)
          repo.dropEndpoint(req.id)
          forgetStreamUsage(req.id)
          forget(req.id)
          settings = repo.catalog()
          break
        case 'endpoint': {
          if (login || (id && !endpoint)) throw new Error('Cannot edit endpoint')
          const url = endpointUrl(req.url)
          if (endpoint && endpoint.url !== url) await credentials.delete(endpoint.id)
          const next = { id: endpoint?.id ?? 'cas-' + randomUUID(), name: req.name.trim(), url, kind: req.kind }
          repo.putEndpoint(next)
          forgetStreamUsage(next.id)
          if (endpoint && (endpoint.url !== url || endpoint.kind !== next.kind)) forget(next.id)
          settings = repo.catalog()
          await refresh(next.id, true)
          break
        }
        case 'refresh': await refresh(undefined, true); break
      }
      return { catalog: await snapshot(), login: login?.view ?? {} }
    })
  }

  async function chatModel(id: string, effort: string, signal: AbortSignal) {
    const identity = modelIdentity(id)
    if (!identity || !repo.enabledModels().includes(id)) return { error: 'Habilitá el modelo en Configuración para usarlo en Chat.' }
    const [provider, modelId] = identity
    if (!enabled(provider)) return { error: 'El proveedor está desactivado.' }
    signal.throwIfAborted()
    const endpoint = settings.endpoints.find(p => p.id === provider)
    if (endpoint) {
      const entry = cached.get(id)
      if (!entry || entry.retired) return { error: 'El modelo local no está disponible. Actualizá el catálogo del proveedor.' }
      if (effort && !entry.levels.includes(effort)) return { error: 'El nivel de esfuerzo ya no está disponible para este modelo.' }
      const { model, level } = registerChatEndpoint(runtime, endpoint, withObserved(entry), effort || entry.defaultEffort || '')
      // Pi has no public way to change the capacity of a running session: a new value applies from the next run.
      const observeCapacity = () => {
        const at = ++asked
        void loadedContext(endpoint, credentials, modelId).then(value => {
          if (!closing && observe(id, endpoint.id, value, at)) return enqueue(async () => { if (!closing) await report() })
        }).catch(() => {})
      }
      if (model) return { model, level, runtime, modelTools: entry.modelTools, observeCapacity }
      return { error: 'No se pudo registrar el modelo local en Pi.' }
    }
    if (provider.startsWith('cas-')) return { error: 'El endpoint del modelo ya no está configurado.' }
    const model = runtime.getModel(provider, modelId)
    if (!model) return { error: 'El modelo no está disponible en Pi.' }
    try {
      const stored = await credentials.read(provider)
      if (!stored || !await runtime.getAuth(model, { signal })) {
        return { error: 'El proveedor necesita autenticación. Revisá sus credenciales en Configuración.' }
      }
    } catch {
      signal.throwIfAborted()
      return { error: 'No se pudo autenticar con el proveedor. Revisá la conexión y tus credenciales.' }
    }
    const levels = getSupportedThinkingLevels(model)
    if (effort && !levels.some(level => level === effort)) return { error: 'El nivel de esfuerzo ya no está disponible para este modelo.' }
    return { model, runtime, level: clampThinkingLevel(model, (effort || (model.reasoning ? defaultThinking(model) : levels[0]) || 'off') as ModelThinkingLevel) }
  }

  return { request, chatModel, close: async () => { closing = true; clearInterval(timer); await cancelCatalogLogin(); await chain; await runtime.settleCredentialWrites() } }
}
