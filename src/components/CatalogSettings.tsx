import { useEffect, useRef, useState, type ReactNode } from 'react'
import { catalogRequest, enableModel, useCatalog } from '../catalog'
import type { CatalogModel, CatalogProvider, CatalogRequest } from '../catalog-contract'
import { Icon } from '../icons'
import { getState, set, setPref, useS } from '../store'
import { effortCapability, ModelSelector } from './ModelSelector'
import { Toggle } from './ui'

type Kind = NonNullable<CatalogProvider['kind']>
type Page = { type: 'list' | 'add' } | { type: 'provider'; id: string } | { type: 'endpoint'; kind: Kind }
const templates = [
  { kind: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  { kind: 'lm-studio', name: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  { kind: 'compatible', name: 'OpenAI-compatible', url: '' },
] as const
const popular = ['anthropic', 'openai', 'openai-codex', 'openrouter', 'google', 'deepseek']
const matches = (text: string, query: string) => text.toLowerCase().includes(query.trim().toLowerCase())
const count = (n: number, singular: string, plural: string) => n + ' ' + (n === 1 ? singular : plural)
const unknown = 'Desconocido'
const yesNo = (value?: boolean) => value === undefined ? unknown : value ? 'Sí' : 'No'
const fmt = (value?: number) => value?.toLocaleString('es-AR') ?? unknown
const status = (p: CatalogProvider) => !p.enabled ? 'Desactivado' : p.available ? 'Disponible' : p.configured ? 'Desconectado' : 'Sin configurar'
const methods = (p: CatalogProvider) => [p.apiKey && 'Clave de API', p.oauth && (p.subscription ? 'OAuth con suscripción' : 'OAuth')].filter(Boolean).join(' / ') || 'Autenticación del proveedor'
const connection = (p: CatalogProvider) => [
  p.custom && (p.kind === 'compatible' ? 'Endpoint compatible' : 'Servidor local'),
  p.method === 'api_key' ? 'Clave de API' : p.method === 'oauth' ? (p.subscription ? 'Suscripción' : 'OAuth') : '',
].filter(Boolean).join(' · ') || methods(p)

function ProviderRow({ name, subtitle, icon, action, children, onClick }: {
  name: string; subtitle: string; icon: string; action: string; children?: ReactNode; onClick: () => void
}) {
  return <button className="pc-row" onClick={onClick}>
    <span className="pc-icon"><Icon n={icon} s={17} /></span>
    <span className="pc-text"><b>{name}</b><small>{subtitle}</small></span>
    {children}<Icon n={action} s={14} />
  </button>
}

function EndpointForm({ kind, provider, busy, onSave }: {
  kind: Kind; provider?: CatalogProvider; busy: boolean; onSave: (request: CatalogRequest) => void
}) {
  const template = templates.find(item => item.kind === kind)!
  return <form className="pc-form" onSubmit={event => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    onSave({ action: 'endpoint', id: provider?.id, kind, name: String(fields.get('name')), url: String(fields.get('url')) })
  }}>
    <label className="lab">Nombre<input className="input" name="name" defaultValue={provider?.name ?? template.name} required maxLength={100} /></label>
    <label className="lab">URL base<input className="input" name="url" type="url" defaultValue={provider?.custom ?? template.url} required /></label>
    <button className="btn" disabled={busy}>Guardar y descubrir</button>
  </form>
}

export function ProvidersSettings() {
  const { catalog, enabled, login, error } = useCatalog()
  const added: string[] | undefined = useS(s => s.prefs.addedProviders)
  const [page, setPage] = useState<Page>({ type: 'list' })
  const [tab, setTab] = useState('General')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [auth, setAuth] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => { panel.current?.closest('.scont')?.scrollTo(0, 0) }, [page, tab])
  const providers = catalog?.providers ?? []
  const mine = providers.filter(p => p.configured || added?.includes(p.id))
  const provider = page.type === 'provider' ? providers.find(p => p.id === page.id) : undefined
  const models = catalog?.models.filter(m => m.provider === provider?.id) ?? []
  const remember = (id: string, keep: boolean) => {
    const ids: string[] = getState().prefs.addedProviders ?? []
    setPref('addedProviders', keep ? [...new Set([...ids, id])] : ids.filter(value => value !== id))
  }
  const navigate = (next: Page, nextTab = 'General') => {
    setQuery('')
    setConfirmRemove(false)
    setTab(nextTab)
    setPage(next)
  }
  const run = async (request: CatalogRequest) => {
    setBusy(true)
    try {
      const reply = await catalogRequest(request)
      if (reply.error) return
      if (request.action === 'login') setAuth(!!reply.login?.active)
      if (request.action === 'logout') remember(request.id, true)
      if (request.action === 'endpoint' && !request.id) {
        const created = reply.catalog?.providers.find(p => p.custom && !providers.some(previous => previous.id === p.id))
        if (created) navigate({ type: 'provider', id: created.id }, 'Modelos')
      }
    } finally { setBusy(false) }
  }
  useEffect(() => {
    if (!auth) return
    const timer = setInterval(() => void catalogRequest({ action: 'status' }), 500)
    return () => { clearInterval(timer); void catalogRequest({ action: 'cancel' }) }
  }, [auth])
  useEffect(() => {
    if (auth && login && !login.active) setAuth(false)
  }, [auth, login])
  const remove = async (p: CatalogProvider) => {
    setBusy(true)
    try {
      const reply = p.custom || p.configured
        ? await catalogRequest({ action: p.custom ? 'remove' : 'logout', id: p.id })
        : {}
      if (reply.error) return
      remember(p.id, false)
      navigate({ type: 'list' })
    } finally { setBusy(false) }
  }
  const searched = providers.filter(p => !mine.includes(p) && matches(p.name + ' ' + p.id, query))
  const nativeGroup = (name: string, items: CatalogProvider[]) => items.length > 0 && <section>
    <h4>{name}</h4>{items.map(p => <ProviderRow key={p.id} name={p.name} subtitle={methods(p)} icon="cloud" action="plus"
      onClick={() => { remember(p.id, true); navigate({ type: 'provider', id: p.id }) }} />)}
  </section>
  const local = templates.filter(item => matches(item.name + (item.kind === 'compatible' ? ' Basalt Strata personalizado' : ''), query))
  const prompt = login?.prompt

  return <div className="pc" ref={panel}>
    {page.type !== 'list' && <button className="pc-back" disabled={busy || auth} onClick={() => navigate({ type: page.type === 'endpoint' ? 'add' : 'list' })}>
      <Icon n="back" s={15} />{page.type === 'endpoint' ? 'Agregar proveedor' : 'Proveedores'}{provider && ' / ' + provider.name}
    </button>}
    {error && <p role="alert">{error}</p>}
    {page.type === 'list' && <>
      <div className="pc-heading"><h3>Proveedores</h3><button className="btn" onClick={() => navigate({ type: 'add' })}><Icon n="plus" s={14} /> Agregar proveedor</button></div>
      {mine.length ? <div className="pc-list">{mine.map(p => <ProviderRow key={p.id} name={p.name}
        subtitle={connection(p) + ' · ' + count((catalog?.models ?? []).filter(m => m.provider === p.id && enabled.has(m.id)).length, 'modelo habilitado', 'modelos habilitados')}
        icon={p.custom ? 'desktop' : 'plugin'} action="chevR" onClick={() => navigate({ type: 'provider', id: p.id })}>
        <span className="pc-status" data-online={p.available}>{status(p)}</span>
      </ProviderRow>)}</div> : <p className="empty">Agregá un proveedor para conectar y descubrir sus modelos.</p>}
    </>}
    {page.type === 'add' && <>
      <h3>Agregar proveedor</h3>
      <input className="input pc-search" placeholder="Buscar proveedor" aria-label="Buscar proveedor" value={query} onChange={e => setQuery(e.target.value)} />
      {nativeGroup('Proveedores populares', popular.flatMap(id => searched.filter(p => p.id === id)))}
      {[false, true].map(custom => {
        const items = local.filter(item => (item.kind === 'compatible') === custom)
        return items.length > 0 && <section key={String(custom)}>
          <h4>{custom ? 'Proveedores personalizados' : 'Proveedores locales'}</h4>
          {items.map(item => <ProviderRow key={item.kind} name={item.name} subtitle={custom ? 'Endpoint personalizado' : 'Servidor local'} icon={custom ? 'plugin' : 'desktop'} action="plus" onClick={() => navigate({ type: 'endpoint', kind: item.kind })} />)}
        </section>
      })}
      {nativeGroup('Otros proveedores', searched.filter(p => !popular.includes(p.id)))}
      {!searched.length && !local.length && <p className="empty">No se encontraron proveedores.</p>}
    </>}
    {page.type === 'endpoint' && <>
      <h3>{templates.find(item => item.kind === page.kind)?.name}</h3>
      <EndpointForm kind={page.kind} busy={busy} onSave={request => void run(request)} />
    </>}
    {provider && <>
      <div className="pc-heading"><span className="pc-icon"><Icon n={provider.custom ? 'desktop' : 'plugin'} s={19} /></span>
        <div className="pc-text"><h3>{provider.name}</h3><small>{connection(provider)}</small></div>
        <span className="pc-status" data-online={provider.available}>{status(provider)}</span>
      </div>
      <nav className="pc-tabs" aria-label="Secciones del proveedor">{['General', 'Modelos', 'Avanzado'].map(name =>
        <button key={name} aria-current={tab === name ? 'page' : undefined} onClick={() => { setTab(name); setConfirmRemove(false) }} disabled={busy || auth}>{name}</button>)}</nav>
      {provider.error && <p role="alert">{provider.error}</p>}
      {tab === 'General' && <>
        {provider.custom && <div className="setrow pc-detail"><span className="pc-text"><b>Endpoint</b><small>{provider.custom}</small></span>
          <button className="btn" disabled={busy || auth} onClick={() => setTab('Avanzado')}>Editar</button></div>}
        <div className="setrow pc-detail"><span className="pc-text"><b>Credenciales</b><small>{provider.authenticated ? 'Autenticación confirmada' : provider.method ? 'Credencial guardada' : 'Sin credenciales guardadas'}</small></span>
          <div className="pc-actions">
            {provider.apiKey && <button className="btn" disabled={busy || auth || !provider.enabled} onClick={() => void run({ action: 'login', id: provider.id, method: 'api_key' })}>Clave de API</button>}
            {provider.oauth && <button className="btn" disabled={busy || auth || !provider.enabled} onClick={() => void run({ action: 'login', id: provider.id, method: 'oauth' })}>{provider.subscription ? 'OAuth con suscripción' : 'OAuth'}</button>}
            {provider.method && <button className="btn" disabled={busy || auth} onClick={() => void run({ action: 'logout', id: provider.id })}>Cerrar sesión</button>}
          </div></div>
        {auth && <div className="setrow pc-detail" aria-live="polite"><div className="pc-text">
          {login?.canOpen && <button className="btn" onClick={() => void catalogRequest({ action: 'openAuth' })}>Abrir navegador</button>}
          {login?.deviceCode && <p>Código de dispositivo <code>{login.deviceCode}</code></p>}
          {prompt ? <form key={prompt.id} onSubmit={e => {
            e.preventDefault()
            const value = String(new FormData(e.currentTarget).get('answer'))
            e.currentTarget.reset()
            void catalogRequest({ action: 'answer', prompt: prompt.id, value })
          }}>
            <label className="lab">{prompt.message}{prompt.type === 'select'
              ? <select name="answer" className="input">{prompt.options?.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select>
              : <input className="input" name="answer" autoFocus required autoComplete="off" type={prompt.type === 'text' ? 'text' : 'password'} placeholder={prompt.placeholder} />}</label>
            <button type="submit" className="btn">Continuar</button>
          </form> : <p>Autenticación en curso…</p>}
        </div><button className="btn" onClick={() => setAuth(false)}>Cancelar</button></div>}
        <div className="setrow pc-detail"><span>Conexión</span><div className="pc-actions">
          <button className="btn" disabled={busy || auth || !provider.enabled || !provider.configured} onClick={() => void run({ action: 'check', id: provider.id })}>Comprobar conexión</button>
          <Toggle label={'Activar ' + provider.name} on={provider.enabled} disabled={busy || auth} onChange={() => void run({ action: 'enable', id: provider.id, enabled: !provider.enabled })} />
        </div></div>
        <div className="setrow pc-detail"><span>{confirmRemove ? '¿Eliminar este proveedor y sus credenciales guardadas?' : 'Eliminar proveedor'}</span>
          <div className="pc-actions">{confirmRemove && <button className="btn" onClick={() => setConfirmRemove(false)} disabled={busy}>Cancelar</button>}
            <button className="btn danger" disabled={busy || auth} onClick={() => confirmRemove ? void remove(provider) : setConfirmRemove(true)}>{confirmRemove ? 'Confirmar eliminación' : 'Eliminar'}</button>
          </div></div>
      </>}
      {tab === 'Modelos' && <ProviderModels models={models} busy={busy} refresh={() => void run({ action: 'check', id: provider.id })} canRefresh={provider.enabled && provider.configured} />}
      {tab === 'Avanzado' && (provider.custom && provider.kind
        ? <EndpointForm key={provider.id + provider.custom + provider.name} kind={provider.kind} provider={provider} busy={busy} onSave={request => void run(request)} />
        : <p className="empty">Este proveedor usa la configuración automática de Pi.</p>)}
    </>}
  </div>
}

function DetailGroup({ title, note, rows, single }: { title: string; note?: string; rows: [string, string | number][]; single?: boolean }) {
  return <section>
    <h5>{title}{note && <span> · {note}</span>}</h5>
    <dl data-single={single}>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </section>
}

function ModelDetails({ model: m }: { model: CatalogModel }) {
  return <div className="pc-model-data">
    <DetailGroup title="Información del modelo" single rows={[['Identificador', m.modelId], ['Protocolo', m.api], ['Origen de los datos', m.source]]} />
    <DetailGroup title="Contexto y límites" rows={[['Contexto máximo', fmt(m.context)], ['Contexto efectivo', fmt(m.effectiveContext)], ['Límite de salida', fmt(m.output)]]} />
    <DetailGroup title="Capacidades" rows={[
      ['Entrada', m.input?.join(', ') ?? unknown], ['Salida', m.outputModes?.join(', ') ?? unknown],
      ['Visión', yesNo(m.input?.includes('image'))], ['Herramientas del modelo', yesNo(m.modelTools)],
      ['Herramientas por protocolo', yesNo(m.tools)], ['Razonamiento', yesNo(m.reasoning)],
      ['Esfuerzo', effortCapability(m)], ['Streaming', yesNo(m.streaming)], ['Caché', yesNo(m.cache)],
    ]} />
    <DetailGroup title="Costos" note="USD por millón de tokens" rows={m.cost
      ? [['Entrada', m.cost.input], ['Salida', m.cost.output], ['Lectura de caché', m.cost.cacheRead], ['Escritura de caché', m.cost.cacheWrite]]
      : [['Precios', unknown]]} />
  </div>
}

function ProviderModels({ models, busy, refresh, canRefresh }: { models: CatalogModel[]; busy: boolean; refresh: () => void; canRefresh: boolean }) {
  const { enabled } = useCatalog()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('available')
  const [expanded, setExpanded] = useState<string>()
  const available = models.filter(m => m.available).length
  const active = models.filter(m => enabled.has(m.id)).length
  const visible = models.filter(m => matches(m.name + ' ' + m.modelId, query) &&
    (filter === 'all' || (filter === 'enabled' ? enabled.has(m.id) : m.available)))
  return <>
    <div className="pc-heading"><h4>Modelos</h4><button className="btn" onClick={refresh} disabled={busy || !canRefresh}><Icon n="refresh" s={14} /> {busy ? 'Actualizando…' : 'Actualizar catálogo'}</button></div>
    <p className="pc-muted">{count(available, 'disponible', 'disponibles')} · {count(active, 'habilitado', 'habilitados')}</p>
    <div className="pc-filters"><input className="input pc-search" placeholder="Buscar modelo" aria-label="Buscar modelo" value={query} onChange={e => setQuery(e.target.value)} />
      <select className="input" aria-label="Filtrar modelos" value={filter} onChange={e => setFilter(e.target.value)}><option value="available">Disponibles</option><option value="enabled">Habilitados</option><option value="all">Todos</option></select></div>
    {!visible.length && <p className="empty">{models.length ? 'No hay modelos con este filtro.' : 'Todavía no se descubrieron modelos para este proveedor.'}</p>}
    <div className="pc-list">{visible.map(m => <div className="pc-model" key={m.id}>
      <div className="pc-model-head">
        <button className="pc-model-title" aria-expanded={expanded === m.id} onClick={() => setExpanded(expanded === m.id ? undefined : m.id)}>
          <b>{m.name} <Icon n={expanded === m.id ? 'chevU' : 'chevD'} s={12} /></b>
          <span className="pc-tags">
            {m.retired ? <span>Retirado</span> : !m.available && <span>No disponible</span>}
            {m.context !== undefined && <span><Icon n="list" s={13} />{fmt(m.context)} tokens</span>}
            {m.input?.includes('image') && <span><Icon n="expand" s={13} />Visión</span>}
            {m.tools === true && <span><Icon n="wrench" s={13} />Herramientas</span>}
            {m.tools === undefined && m.modelTools === true && <span><Icon n="wrench" s={13} />Herramientas del modelo</span>}
            {m.reasoning === true && <span><Icon n="brain" s={13} />Razonamiento</span>}
          </span>
        </button>
        <Toggle label={'Habilitar ' + m.name} on={enabled.has(m.id)} onChange={() => enableModel(m.id, !enabled.has(m.id))} />
      </div>
      {expanded === m.id && <ModelDetails model={m} />}
    </div>)}</div>
  </>
}

export function DefaultModelSetting() {
  const defaults = useS(s => s.defaults)
  return <div className="setrow"><span className="tx">Modelo predeterminado</span>
    <ModelSelector className="dd model-select" model={defaults.model} effort={defaults.effort}
      onChange={selection => set(s => ({ defaults: { ...s.defaults, ...selection } }))} />
  </div>
}
