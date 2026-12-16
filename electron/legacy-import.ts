import { BrowserWindow } from 'electron'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Repositories, Endpoint } from './repositories'
import type { CatalogModel } from '../src/catalog-contract'
import { modelIdentity, record } from '../src/persistence-contract'
import { cleanUi } from './ui-state'

async function readLegacy(file: string) {
  try {
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) as unknown
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

function legacyEndpoint(raw: unknown): raw is Endpoint {
  const p = record(raw)
  if (typeof p.id !== 'string' || !p.id.startsWith('cas-') || typeof p.name !== 'string' ||
    typeof p.url !== 'string' || !['ollama', 'lm-studio', 'compatible'].includes(String(p.kind))) return false
  try {
    const url = new URL(p.url)
    return (url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) &&
      !url.username && !url.password && !url.search && !url.hash
  } catch { return false }
}

export async function importFiles(profile: string, repo: Repositories) {
  if (!repo.imported('file:catalog-v1')) {
    const legacy = record(await readLegacy(path.join(profile, 'pi-cas-v1', 'catalog.json')))
    const endpoints = Array.isArray(legacy.endpoints) ? legacy.endpoints.filter(legacyEndpoint) : []
    if (Array.isArray(legacy.endpoints) && endpoints.length !== legacy.endpoints.length) throw new Error('Invalid legacy endpoints')
    const models: CatalogModel[] = []
    for (const raw of Array.isArray(legacy.models) ? legacy.models : []) {
      const m = record(raw)
      const identity = modelIdentity(m.id)
      if (!identity || !identity[0].startsWith('cas-') || m.provider !== identity[0] || m.modelId !== identity[1] ||
        typeof m.name !== 'string' || typeof m.source !== 'string' || typeof m.api !== 'string') continue
      // Select only catalog metadata. Never carry arbitrary keys into the cache.
      const { id, name, provider, modelId, api, source, retired, context, effectiveContext, output, input, outputModes,
        reasoning, modelTools, tools, streaming, cache, levels, defaultEffort, cost } = m
      const filteredCost = Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite']
        .flatMap(key => typeof record(cost)[key] === 'number' ? [[key, record(cost)[key]]] : []))
      models.push({ id, name, provider, modelId, api, source, retired, context, effectiveContext, output, input, outputModes,
        reasoning, modelTools, tools, streaming, cache, levels, defaultEffort, cost: cost && filteredCost, available: false } as CatalogModel)
    }
    repo.import('file:catalog-v1', () => repo.importCatalog(
      Array.isArray(legacy.disabled) ? legacy.disabled.filter(id => typeof id === 'string' && id.length <= 128) : [],
      endpoints, models,
    ))
  }
  if (!repo.imported('file:window-v1')) {
    const w = record(await readLegacy(path.join(profile, 'window-state.json')))
    const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
    repo.import('file:window-v1', () => {
      if (!repo.window() && integer(w.width) && w.width > 0 && integer(w.height) && w.height > 0) {
        repo.setWindow({ width: w.width, height: w.height, maximized: w.maximized === true,
          x: integer(w.x) ? w.x : undefined, y: integer(w.y) ? w.y : undefined }, true)
      }
    })
  }
}

type LegacyStorage = { state: string | null; models: string | null }
const readValues = `({
  state: localStorage.getItem('cd19-state-v3'),
  models: localStorage.getItem('cas-enabled-models')
})`

/** Read Chromium storage from its original origin without starting Vite or running old application code. */
export async function visitOrigin(url: string, expression: string) {
  const reader = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  let timeout: ReturnType<typeof setTimeout> | undefined
  const read = async () => {
    await reader.loadURL('about:blank')
    const transport = reader.webContents.debugger
    transport.attach('1.3')
    transport.on('message', (_event, method, params) => {
      if (method !== 'Fetch.requestPaused') return
      void transport.sendCommand('Fetch.fulfillRequest', {
        requestId: params.requestId, responseCode: 200,
        responseHeaders: [
          { name: 'Content-Type', value: 'text/html' },
          { name: 'Cache-Control', value: 'no-store' },
          { name: 'Content-Security-Policy', value: "default-src 'none'" },
        ],
        body: Buffer.from('<!doctype html><title>CAS</title>').toString('base64'),
      }).catch(() => { if (!reader.isDestroyed()) reader.destroy() })
    })
    await transport.sendCommand('Network.enable')
    await transport.sendCommand('Network.setBypassServiceWorker', { bypass: true })
    await transport.sendCommand('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
    await reader.loadURL(url)
    const result = await transport.sendCommand('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error('Could not read Chromium storage: ' + (result.exceptionDetails.exception?.className ?? 'unknown'))
    return result.result.value
  }
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('Legacy storage read timed out')), 8000) }),
    ])
  } finally {
    clearTimeout(timeout)
    if (!reader.isDestroyed()) reader.destroy()
  }
}

export async function importBrowser(repo: Repositories, appUrl: string, devUrl?: string) {
  const origins = [appUrl, 'http://localhost:5173/', 'http://127.0.0.1:5173/']
  if (devUrl) {
    const url = new URL(devUrl)
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]') origins.push(url.origin + '/')
  }
  for (const url of new Set(origins)) {
    const source = 'browser:v1:' + (url.startsWith('file:') ? 'compiled' : new URL(url).origin)
    if (repo.imported(source)) continue
    const raw: LegacyStorage = await visitOrigin(url, readValues)
    const state = cleanUi(raw.state ? JSON.parse(raw.state) : undefined, true)
    const models: unknown = raw.models ? JSON.parse(raw.models) : undefined
    repo.import(source, () => repo.importUi(state, Array.isArray(models) ? models.filter(value => !!modelIdentity(value)) : []))
  }
}
