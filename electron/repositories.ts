import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './database'
import { modelIdentity, record, type WindowState } from '../src/persistence-contract'
import type { CatalogModel } from '../src/catalog-contract'
import type { ChatTitle } from '../src/chat-contract'
import { workspaceState } from './workspaces'

export type Endpoint = { id: string; name: string; url: string; kind: 'ollama' | 'lm-studio' | 'compatible' }

export function repositories(db: DatabaseSync) {
  const statement = (sql: string) => db.prepare(sql)
  const ensureProvider = statement('INSERT OR IGNORE INTO providers(id) VALUES (?)')
  const ensureModel = statement('INSERT OR IGNORE INTO model_refs(provider_id, model_id) VALUES (?, ?)')
  const registerModel = (identity: [string, string]) => {
    ensureProvider.run(identity[0])
    ensureModel.run(...identity)
    return identity
  }
  const setProvider = statement('INSERT INTO providers(id, enabled) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled')
  const importProvider = statement('INSERT OR IGNORE INTO providers(id, enabled) VALUES (?, ?)')
  const importEndpoint = statement('INSERT OR IGNORE INTO endpoints VALUES (?, ?, ?, ?)')
  const putEndpoint = statement('INSERT INTO endpoints VALUES (?, ?, ?, ?) ON CONFLICT(provider_id) DO UPDATE SET name=excluded.name, url=excluded.url, kind=excluded.kind')
  const dropEndpoint = statement('DELETE FROM endpoints WHERE provider_id = ?')
  const getEndpoints = statement('SELECT provider_id AS id, name, url, kind FROM endpoints ORDER BY rowid')
  const getDisabled = statement('SELECT id FROM providers WHERE enabled = 0 ORDER BY id')
  const putCache = statement('INSERT INTO local_models VALUES (?, ?, ?) ON CONFLICT(provider_id, model_id) DO UPDATE SET payload = excluded.payload WHERE payload <> excluded.payload')
  const importCache = statement('INSERT OR IGNORE INTO local_models VALUES (?, ?, ?)')
  const getCache = statement('SELECT payload FROM local_models')
  const putEnabled = statement('UPDATE model_refs SET enabled = ? WHERE provider_id = ? AND model_id = ?')
  const importEnabled = statement('UPDATE model_refs SET enabled = 1 WHERE provider_id = ? AND model_id = ? AND enabled IS NULL')
  const getEnabled = statement('SELECT provider_id, model_id FROM model_refs WHERE enabled = 1')
  const putEffort = statement('UPDATE model_refs SET effort = ? WHERE provider_id = ? AND model_id = ?')
  const importEffort = statement('UPDATE model_refs SET effort = ? WHERE provider_id = ? AND model_id = ? AND effort IS NULL')
  const getEfforts = statement('SELECT provider_id, model_id, effort FROM model_refs WHERE effort IS NOT NULL')
  const putAdded = statement('INSERT INTO added_providers VALUES (?, ?) ON CONFLICT(provider_id) DO UPDATE SET added = excluded.added')
  const importAdded = statement('INSERT OR IGNORE INTO added_providers VALUES (?, 1)')
  const getAdded = statement('SELECT provider_id FROM added_providers WHERE added = 1')
  const putPref = statement('INSERT INTO preferences VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET value = excluded.value, live = 1 WHERE value <> excluded.value OR live = 0')
  const importPref = statement('INSERT OR IGNORE INTO preferences VALUES (?, ?, 0)')
  const getPref = statement('SELECT value, live FROM preferences WHERE key = ?')
  const mergeImported = statement('UPDATE preferences SET value = ? WHERE key = ? AND live = 0')
  const getPrefs = statement('SELECT key, value FROM preferences')
  const putDefault = statement('INSERT INTO default_model VALUES (1, ?, ?, ?) ON CONFLICT(singleton) DO UPDATE SET provider_id=excluded.provider_id, model_id=excluded.model_id, effort=excluded.effort')
  const importDefault = statement('INSERT OR IGNORE INTO default_model VALUES (1, ?, ?, ?)')
  const getDefault = statement('SELECT provider_id, model_id, effort FROM default_model')
  const windowColumns = 'x, y, width, height, maximized'
  const putWindow = statement(`INSERT INTO window_state VALUES (1, ?, ?, ?, ?, ?) ON CONFLICT(singleton) DO UPDATE SET
    x=excluded.x, y=excluded.y, width=excluded.width, height=excluded.height, maximized=excluded.maximized`)
  const importWindow = statement('INSERT OR IGNORE INTO window_state VALUES (1, ?, ?, ?, ?, ?)')
  const getWindow = statement('SELECT ' + windowColumns + ' FROM window_state')
  const hasImport = statement('SELECT 1 FROM imports WHERE source = ?')
  const markImport = statement('INSERT INTO imports(source) VALUES (?)')
  const idOf = (row: Record<string, unknown>) => JSON.stringify([row.provider_id, row.model_id])
  const writeModel = (id: string, enabled: boolean, importing = false) => {
    const identity = modelIdentity(id)
    if (!identity) throw new Error('Invalid model identity')
    registerModel(identity)
    if (importing) importEnabled.run(...identity)
    else putEnabled.run(Number(enabled), ...identity)
  }
  const endpoint = (value: Endpoint, importing = false) => {
    ensureProvider.run(value.id)
    const update = importing ? importEndpoint : putEndpoint
    update.run(value.id, value.name, value.url, value.kind)
  }
  const cache = (models: CatalogModel[], importing = false) => {
    const update = importing ? importCache : putCache
    for (const model of models) {
      const identity = registerModel([model.provider, model.modelId])
      update.run(...identity, JSON.stringify({ ...model, available: false }))
    }
  }
  const setWindow = (state: WindowState, importing = false) => {
    (importing ? importWindow : putWindow).run(state.x ?? null, state.y ?? null, state.width, state.height, Number(state.maximized))
  }
  const writeState = (state: Record<string, unknown>, importing = false) => {
    const pref = importing ? importPref : putPref
    const prefs = record(state.prefs)
    const defaults = record(state.defaults)
    for (const [key, value] of Object.entries(state)) {
      if (key === 'prefs' || key === 'defaults') continue
      const name = 'state.' + key
      const existing = importing ? getPref.get(name) : undefined
      if (existing?.live === 0 && ['convs', 'projects', 'scheduled'].includes(key) && Array.isArray(value)) {
        const prior = JSON.parse(String(existing.value)) as Record<string, unknown>[]
        const items = new Map(prior.map(item => [item.id, item]))
        for (const item of value) {
          const current = items.get(item.id)
          if (!current) items.set(item.id, item)
          else for (const field of ['msgs', 'chat']) {
            const primary = current[field]
            const extra = item[field]
            if (Array.isArray(primary) && Array.isArray(extra)) {
              const ids = new Set(primary.map(message => message.id))
              current[field] = [...primary, ...extra.filter(message => !ids.has(message.id))]
            }
          }
        }
        mergeImported.run(JSON.stringify([...items.values()]), name)
      } else if (existing?.live === 0 && key === 'drafts') {
        mergeImported.run(JSON.stringify({ ...record(value), ...record(JSON.parse(String(existing.value))) }), name)
      } else if (!importing && key === 'convs' && Array.isArray(value)) {
        // Main publishes session titles. A queued renderer snapshot must not overwrite a newer title.
        const stored = getPref.get(name)
        const previous = stored ? JSON.parse(String(stored.value)) as Record<string, unknown>[] : []
        const prior = new Map(previous.map(item => [item.id, item]))
        const merged = value.map(item => {
          const current = prior.get(item.id)
          return item.runtime === 'pi' && current?.titleSource ? { ...item, title: current.title, titleSource: current.titleSource } : item
        })
        pref.run(name, JSON.stringify(merged))
      } else pref.run(name, JSON.stringify(value))
    }
    if (Object.hasOwn(defaults, 'model')) {
      const identity = modelIdentity(defaults.model)
      if (identity) registerModel(identity)
      ;(importing ? importDefault : putDefault).run(identity?.[0] ?? null, identity?.[1] ?? null, String(defaults.effort ?? ''))
    }
    for (const key of ['perm', 'where']) {
      if (Object.hasOwn(defaults, key)) pref.run('default.' + key, JSON.stringify(defaults[key]))
    }
    if (Array.isArray(prefs.addedProviders)) {
      const ids = new Set<string>(prefs.addedProviders)
      for (const id of ids) {
        ensureProvider.run(id)
        if (importing) importAdded.run(id)
        else putAdded.run(id, 1)
      }
      if (!importing) for (const row of getAdded.all()) {
        const id = String(row.provider_id)
        if (!ids.has(id)) putAdded.run(id, 0)
      }
    }
    for (const [id, effort] of Object.entries(record(prefs.modelEfforts))) {
      const identity = modelIdentity(id)
      if (identity && typeof effort === 'string') {
        registerModel(identity)
        ;(importing ? importEffort : putEffort).run(effort, ...identity)
      }
    }
    for (const [key, value] of Object.entries(prefs)) {
      if (!['modelEfforts', 'addedProviders', 'envs', 'envPins'].includes(key)) pref.run('pref.' + key, JSON.stringify(value))
    }
  }
  const dropChatFile = statement('DELETE FROM chat_sessions WHERE conversation_id = ?')
  const getChatFile = statement('SELECT filename FROM chat_sessions WHERE conversation_id = ?')
  const putChatFile = statement('INSERT INTO chat_sessions VALUES (?, ?) ON CONFLICT(conversation_id) DO UPDATE SET filename = excluded.filename')
  const storedConversations = (): Record<string, unknown>[] => {
    const row = getPref.get('state.convs')
    return row ? JSON.parse(String(row.value)) : []
  }
  return {
    conversationKind(id: string) { return storedConversations().find(item => item.id === id)?.kind },
    chatTitle(id: string) {
      const item = storedConversations().find(item => item.id === id && item.runtime === 'pi')
      return item && typeof item.title === 'string' ? { title: item.title, titleSource: item.titleSource } : undefined
    },
    setChatTitle(id: string, title: ChatTitle) {
      const items = storedConversations()
      const item = items.find(item => item.id === id && item.runtime === 'pi')
      if (!item || item.titleSource === 'manual' && title.titleSource !== 'manual' ||
          item.title === title.title && item.titleSource === title.titleSource) return
      Object.assign(item, title)
      putPref.run('state.convs', JSON.stringify(items))
    },
    setProfileAvatar: (avatar: string | null) => { putPref.run('state.profileAvatar', JSON.stringify(avatar)) },
    chatFile: (id: string) => getChatFile.get(id)?.filename as string | undefined,
    setChatFile: (id: string, filename: string) => { putChatFile.run(id, filename) },
    removeChatFile: (id: string) => { dropChatFile.run(id) },
    imported: (source: string) => !!hasImport.get(source),
    import(source: string, apply: () => void) {
      transaction(db, () => {
        if (hasImport.get(source)) return
        apply()
        markImport.run(source)
      })
    },
    catalog() {
      return {
        disabled: getDisabled.all().map(row => String(row.id)),
        endpoints: getEndpoints.all() as unknown as Endpoint[],
        models: getCache.all().map(row => JSON.parse(String(row.payload)) as CatalogModel),
      }
    },
    setProvider(id: string, enabled: boolean) { setProvider.run(id, Number(enabled)) },
    putEndpoint(value: Endpoint) { transaction(db, () => endpoint(value)) },
    dropEndpoint(id: string) {
      transaction(db, () => { dropEndpoint.run(id); setProvider.run(id, 1) })
    },
    cache(models: CatalogModel[]) { transaction(db, () => cache(models)) },
    importCatalog(disabled: string[], endpoints: Endpoint[], models: CatalogModel[]) {
      for (const id of disabled) importProvider.run(id, 0)
      for (const value of endpoints) endpoint(value, true)
      cache(models, true)
    },
    window(): WindowState | undefined {
      const row = getWindow.get()
      if (row) return {
        x: row.x === null ? undefined : Number(row.x), y: row.y === null ? undefined : Number(row.y),
        width: Number(row.width), height: Number(row.height), maximized: Boolean(row.maximized),
      }
    },
    setWindow,
    /** The theme configured in CAS, needed before the window exists. */
    theme(): 'light' | 'dark' | 'system' | undefined {
      const row = getPref.get('theme')
      const value: unknown = row && JSON.parse(String(row.value))
      return value === 'light' || value === 'dark' || value === 'system' ? value : undefined
    },
    desktopPreferences() {
      const on = (key: string) => { const row = getPref.get('pref.' + key); return !row || String(row.value) !== 'false' }
      return { tray: on('tray'), notify: on('notif'), sound: on('sound') }
    },
    enabledModels: () => getEnabled.all().map(idOf),
    setModel(id: string, enabled: boolean) { transaction(db, () => writeModel(id, enabled)) },
    importUi(state: Record<string, unknown>, models: string[]) {
      writeState(state, true)
      for (const id of models) writeModel(id, true, true)
    },
    saveUi(state: Record<string, unknown>) { transaction(db, () => writeState(state)) },
    ui() {
      const state: Record<string, unknown> = {}
      const prefs: Record<string, unknown> = {
        addedProviders: getAdded.all().map(row => row.provider_id),
        modelEfforts: Object.fromEntries(getEfforts.all().map(row => [idOf(row), row.effort])),
      }
      const selected = getDefault.get()
      const defaults: Record<string, unknown> = selected
        ? { model: selected.provider_id === null ? '' : idOf(selected), effort: selected.effort } : {}
      for (const row of getPrefs.all()) {
        const key = String(row.key)
        const value: unknown = JSON.parse(String(row.value))
        const split = key.indexOf('.')
        const target = key.startsWith('pref.') ? prefs : key.startsWith('default.') ? defaults : state
        target[key.slice(split + 1)] = value
      }
      const environments = workspaceState(db)
      prefs.envs = environments.workspaces
      prefs.envPins = environments.workspaces.filter(env => env.favorite).map(env => env.name)
      Object.assign(defaults, environments.selection)
      return { ...state, prefs, defaults }
    },
  }
}
export type Repositories = ReturnType<typeof repositories>
