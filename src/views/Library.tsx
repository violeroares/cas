import { archiveConv, unarchiveConv } from '../session-close'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import { Toggle } from '../components/ui'
import { convMenu } from '../components/Shell'
import { createConv, getState, go, openMenu, openModal, set, setPref, toast, togglePanel, uid, updateConv, useS } from '../store'
import type { Conv, MenuItem, Project } from '../types'
import './library.css'

const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
function when(ts: number, prefix = 'Actualizado') {
  const m = (Date.now() - ts) / 60000
  if (m < 60) return `${prefix} hace ${Math.max(1, Math.floor(m))} min`
  if (m < 1440) return `${prefix} hace ${Math.floor(m / 60)} h`
  const d = Math.floor(m / 1440); if (d === 1) return `${prefix} ayer`; if (d === 2) return `${prefix} anteayer`
  const x = new Date(ts); return `${prefix} ${x.getDate()} ${MES[x.getMonth()]}`
}
type Art = { id: string; title: string; kind: string; opened: string; pub?: boolean; preview?: 'shot' | 'blank' | 'doc'; at?: number }
const KINDS: [string, string, string, string, string, boolean?][] = [
  ['doc', 'Documentos', 'file', '#cfe3fb', '#2a73d9'], ['slides', 'Diapositivas', 'slideI', '#fbd9c8', '#b8481e'], ['sheet', 'Hoja de cálculo', 'table', '#cfeccd', '#1b8a3c', true],
  ['design', 'Diseño', 'palette', '#dcd6fb', '#5b45c9'], ['data', 'Datos', 'bars', '#fbd0d0', '#c42f2f'], ['board', 'Pizarra', 'shapes', '#fbd0e0', '#d6347e', true]]
const Tab = ({ cur, k, set: s }: { cur: string; k: string; set: (k: string) => void }) => <button className={'ltab' + (cur === k ? ' on' : '')} onClick={() => s(k)}>{k}</button>
const Dd = ({ label, items, w = 220 }: { label: string; items: { label: string; on: () => void; checked?: boolean; disabled?: boolean }[]; w?: number }) =>
  <button className="ldd" onClick={e => openMenu(e.currentTarget, items.map(i => ({ label: i.label, checked: i.checked, disabled: i.disabled, onClick: i.on })), w)}>{label}<Icon n="chevD" s={12} /></button>

function Tile({ k }: { k: typeof KINDS[number] }) {
  return <div className="tilew"><button className="tile" style={{ background: k[3] }} onClick={() => toast(`${k[1]}: nuevo (simulado)`)}>{k[5] && <span className="beta">Beta</span>}
    <svg className="sq" viewBox="0 0 110 76" aria-hidden><path d="M0 52c14-22 22 10 36-4s20-26 38-8 24 10 36-6" fill="none" stroke={k[4]} strokeOpacity=".12" strokeWidth="3" /></svg><span style={{ color: k[4] }}><Icon n={k[2]} s={34} style={{ strokeWidth: 1.4 }} /></span></button><div className="tl">{k[1]}</div></div>
}
function Thumb({ a, onClick }: { a: Art; onClick: () => void }) {
  return <button className="lcard" onClick={onClick}><div className="lth">{a.preview === 'blank' ? <div className="blank"><Icon n="copy" s={22} /></div> : a.preview === 'doc' ? <div className="docp"><h4>{a.title}</h4><i /><i /><i style={{ width: '70%' }} /></div> : <div className="shotp"><b /><i /><i /><i style={{ width: '60%' }} /><s /></div>}</div>
    <div className="lt">{a.title}</div><div className="ls"><span>Abierto {a.opened}</span>{a.pub && <Icon n="globe" s={15} />}</div></button>
}

function Tiles({ onMore }: { onMore: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  const ref = useRef<HTMLDivElement>(null); const [edge, setEdge] = useState({ l: false, r: false })
  useEffect(() => {
    const el = ref.current!; const up = () => setEdge({ l: el.scrollLeft > 4, r: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 })
    up(); el.addEventListener('scroll', up); const ro = new ResizeObserver(up); ro.observe(el)
    return () => { el.removeEventListener('scroll', up); ro.disconnect() }
  }, [])
  const move = (d: number) => ref.current!.scrollBy({ left: d * ref.current!.clientWidth * .75, behavior: 'smooth' })
  return <div className="tcar">
    <div className="tiles" ref={ref}>{KINDS.map(k => <Tile key={k[0]} k={k} />)}<button className="tplus" aria-label="Más tipos" onClick={onMore}><Icon n="plus" s={16} /></button></div>
    {edge.l && <button className="tarr l" aria-label="Anteriores" onClick={() => move(-1)}><Icon n="back" s={15} /></button>}
    {edge.r && <button className="tarr r" aria-label="Siguientes" onClick={() => move(1)}><Icon n="fwd" s={15} /></button>}
  </div>
}

/** Mantiene la fila resaltada mientras su menú está abierto. */
function holdMenu(setMenu: (v: boolean) => void) {
  setMenu(true)
  const t = setInterval(() => { if (!getState().menu) { setMenu(false); clearInterval(t) } }, 150)
}
/** Menú de una sesión de Code. En modo chat sigue el menú de Tu biblioteca de Claude Desktop: sin «Abrir PR» y con «Marcar como completado». */
function codeMenu(c: Conv, chat = false): MenuItem[] {
  const items: MenuItem[] = [
      { label: 'Abrir PR', kbd: 'G', onClick: () => toast('Abrir PR (simulado)') }, { label: 'Abrir en', items: ['VS Code', 'Terminal', 'Explorador de archivos'].map(x => ({ label: x, onClick: () => toast('Abrir en ' + x + ' (simulado)') })) }, { sep: true },
      { label: c.pinned ? 'Desfijar' : 'Fijar', kbd: 'P', onClick: () => updateConv(c.id, { pinned: !c.pinned }) }, { label: 'Marcar como no leído', kbd: 'U', onClick: () => toast('Marcada como no leída (simulado)') }, { label: 'Cambiar nombre', kbd: 'R', onClick: () => openModal({ k: 'rename', id: c.id, value: c.title }) }, { sep: true },
      { label: 'Bifurcar', kbd: 'F', onClick: () => { createConv('code', { title: c.title + ' (copia)', msgs: c.msgs, env: c.env }); toast('Sesión bifurcada') } }, { label: 'Más', items: [{ label: 'Copiar enlace', onClick: () => { navigator.clipboard?.writeText('https://claude.ai/code/' + c.id); toast('Enlace copiado') } }] }, { sep: true },
      { label: c.archived ? 'Desarchivar' : 'Archivar', kbd: 'A', onClick: () => c.archived ? unarchiveConv(c.id) : void archiveConv(c.id) }, { label: 'Eliminar', kbd: 'Retroceso', danger: true, onClick: () => openModal({ k: 'delete', id: c.id, what: 'conv' }) }]
  if (!chat) return items
  const out = items.filter(it => it.label !== 'Abrir PR')
  out.splice(out.findIndex(it => it.label === 'Marcar como no leído') + 1, 0, { label: 'Marcar como completado', disabled: true })
  return out
}

function CodeRow({ c }: { c: Conv }) {
  const [menu, setMenu] = useState(false); const open = () => go({ n: 'conv', id: c.id }, 'code')
  const openRowMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation(); holdMenu(setMenu)
    openMenu(e.currentTarget, codeMenu(c), 200)
  }
  return <div className={'lrow code' + (menu ? ' on' : '')} role="button" tabIndex={0} onClick={open} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) open() }}>
    <div className="lmain"><div className="t"><span>{c.title}</span><button className="ib lmo" aria-label={'Opciones de ' + c.title} onClick={openRowMenu}><Icon n="more" s={15} /></button></div>
      <div className="s">{c.status === 'failed' ? `Fallido · ${when(c.updated, '').trim()}` : when(c.updated)} · <Icon n={c.where === 'Nube' ? 'cloud' : 'laptop'} s={13} /> {c.where ?? 'Local'}</div></div>{c.status === 'merged' && <span className="merged"><Icon n="branch" s={13} />Fusionado</span>}</div>
}

// Recientes agrupados por día (en los dos modos) y la pestaña Chats del modo chat, como en Claude Desktop.
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const dayStart = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime() }
function dayLabel(ts: number) {
  const diff = Math.round((dayStart(Date.now()) - dayStart(ts)) / 86400000)
  if (diff <= 0) return 'Hoy'; if (diff === 1) return 'Ayer'
  const d = new Date(ts); return `${DIAS[d.getDay()]}, ${d.getDate()} ${MES[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`
}
function clock(ts: number) { const d = new Date(ts); const h = d.getHours(); return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'a.m.' : 'p.m.'}` }
function ago(ts: number) { const m = (Date.now() - ts) / 60000; return m < 60 ? `hace ${Math.max(1, Math.floor(m))} min` : `hace ${Math.floor(m / 60)} h` }
type Recent = { id: string; title: string; at: number; conv?: Conv; art?: Art }

function MiniThumb({ a }: { a: Art }) {
  return <div className="rthumb" aria-hidden>{a.preview === 'doc' ? <div className="docp"><h4>{a.title}</h4><i /><i /></div> : a.preview === 'shot' ? <div className="shotp"><b /><i /><i /><s /></div> : <div className="blank"><Icon n="copy" s={16} /></div>}</div>
}
function RecentRow({ r, projects, onArt, chat }: { r: Recent; projects: Project[]; onArt: (a: Art) => void; chat: boolean }) {
  const [menu, setMenu] = useState(false); const c = r.conv
  const open = () => c ? go({ n: 'conv', id: c.id }, c.kind === 'code' ? 'code' : 'chat') : r.art && onArt(r.art)
  const openRowMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation(); if (!c) return; holdMenu(setMenu)
    if (c.kind === 'code') openMenu(e.currentTarget, codeMenu(c, chat), chat ? 232 : 200); else convMenu(e, c)
  }
  const time = dayLabel(r.at) === 'Hoy' ? ago(r.at) : clock(r.at)
  const where = c?.kind === 'code' ? (c.env && c.env !== 'Sin proyecto' ? c.env : undefined) : projects.find(p => p.id === c?.projectId)?.name
  return <div className={'lrow rrow' + (menu ? ' on' : '')} role="button" tabIndex={0} onClick={open} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) open() }}>
    <div className="lmain"><div className="t"><span>{r.title}</span>{c && <button className="ib lmo" aria-label={'Opciones de ' + r.title} onClick={openRowMenu}><Icon n="more" s={15} /></button>}</div>
      <div className="s">{c ? (c.kind === 'code' ? 'Sesión de Code' : 'Chat') : 'Artefacto'} · {time}{c?.status && <> · <b>{c.status === 'failed' ? 'Fallido' : 'Fusionado'}</b></>}{where && <> · {where}</>}</div></div>
    {r.art && <MiniThumb a={r.art} />}</div>
}
type ChatItem = { id: string; title: string; at: number; run: () => void }
function ChatRow({ x }: { x: ChatItem }) {
  return <div className="lrow code crow" role="button" tabIndex={0} onClick={x.run} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) x.run() }}>
    <div className="lmain"><div className="t"><span>{x.title}</span></div><div className="s">{when(x.at)}</div></div></div>
}

export function Library() {
  const chatMode = useS(s => s.mode === 'chat'); const projects = useS(s => s.projects)
  const [tab, setTab] = useState(chatMode ? 'Recientes' : 'Code'); const [view, setView] = useState<'grid' | 'list'>('grid'); const [q, setQ] = useState(''); const [arts, setArts] = useState<Art[]>([])
  const [folder, setFolder] = useState<string | null>(null); const [state, setState] = useState('Activos'); const [tpl, setTpl] = useState('Plantilla'); const [who, setWho] = useState('Cualquier persona'); const [pinnedOnly, setPinnedOnly] = useState(false)
  const [more, setMore] = useState<Record<string, boolean>>({})
  // Filtros propios del modo chat (Recientes y Chats).
  const [owner, setOwner] = useState('De cualquier persona'); const [rstate, setRstate] = useState('Activos'); const [ctype, setCtype] = useState('Todos')
  // Opciones del botón de filtros de la pestaña Code.
  const [grp, setGrp] = useState('Carpeta'); const [sort, setSort] = useState('Última actualización'); const [envF, setEnvF] = useState('Todo')
  useEffect(() => { setTab(t => chatMode ? (t === 'Code' ? 'Recientes' : t) : (t === 'Chats' ? 'Code' : t)) }, [chatMode])
  // Encabezado fijo al hacer scroll: la barra de pestañas y filtros, y en Recientes la fecha del día que se está viendo.
  const sc = useRef<HTMLDivElement>(null); const bar = useRef<HTMLDivElement>(null)
  const stick = () => {
    const el = sc.current, b = bar.current; if (!el || !b) return
    b.classList.toggle('stuck', el.scrollTop > 0 && b.getBoundingClientRect().top <= el.getBoundingClientRect().top + .5)
    el.querySelectorAll<HTMLElement>('.rday').forEach(d => { const h = d.firstElementChild as HTMLElement | null; h?.classList.toggle('stuck', h.getBoundingClientRect().top > d.getBoundingClientRect().top + .5) })
  }
  useEffect(() => {
    const b = bar.current!; const ro = new ResizeObserver(() => { sc.current?.style.setProperty('--lbar-h', b.offsetHeight + 'px'); stick() })
    ro.observe(b); return () => ro.disconnect()
  }, [])
  useEffect(() => { stick() })
  const convs = useS(s => s.convs); const dismissed = useS(s => !!s.prefs.designBanner); const sched = useS(s => s.scheduled); const inp = useRef<HTMLInputElement>(null)
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); inp.current?.focus() } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  const l = q.toLowerCase()
  const open = (a: Art) => { createConv('chat', { title: a.title, msgs: [{ id: uid(), role: 'assistant', blocks: [{ t: 'text', text: 'Aquí tienes: ' + a.title }, { t: 'artifact', id: 'a3', title: a.title }] }] }); setTimeout(() => togglePanel('browser'), 50) }
  const keep = (archived?: boolean) => rstate === 'Todos' || (rstate === 'Activos') === !archived
  const whereOf = (c: Conv) => c.where ?? 'Local'
  const code = convs.filter(c => c.kind === 'code' && keep(c.archived) && c.title.toLowerCase().includes(l) && (!folder || c.env === folder) && (envF === 'Todo' || whereOf(c) === envF))
    .sort(sort === 'Nombre' ? (a, b) => a.title.localeCompare(b.title, 'es') : (a, b) => b.updated - a.updated)
  // Agrupar por Carpeta usa la carpeta de la sesión, por Entorno usa dónde se ejecuta y Ninguno deja una sola lista sin encabezado.
  const groupOf = (c: Conv) => grp === 'Ninguno' ? '' : grp === 'Entorno' ? whereOf(c) : c.env ?? 'Sin proyecto'
  const groups = [...new Set(code.map(groupOf))].map(g => [g, code.filter(c => groupOf(c) === g)] as [string, Conv[]])
  // Cada modo muestra solo lo suyo: chats en modo chat y sesiones de Code en modo Code.
  const recents: Recent[] = [...convs.filter(c => c.kind === (chatMode ? 'chat' : 'code') && keep(c.archived) && c.title.toLowerCase().includes(l)).map(c => ({ id: c.id, title: c.title, at: c.updated, conv: c })),
    ...(rstate === 'Archivado' ? [] : arts.filter(a => a.title.toLowerCase().includes(l)).map(a => ({ id: a.id, title: a.title, at: a.at ?? Date.now(), art: a })))].sort((a, b) => b.at - a.at)
  const days = recents.reduce<[string, Recent[]][]>((acc, r) => { const d = dayLabel(r.at); const last = acc[acc.length - 1]; if (last?.[0] === d) last[1].push(r); else acc.push([d, [r]]); return acc }, [])
  const chats: ChatItem[] = [...(ctype === 'Proyectos' ? [] : convs.filter(c => c.kind === 'chat' && keep(c.archived) && c.title.toLowerCase().includes(l))
    .map(c => ({ id: c.id, title: c.title, at: c.updated, run: () => go({ n: 'conv', id: c.id }, 'chat') }))),
    ...(ctype === 'Proyectos' ? projects.filter(p => keep(p.archived) && p.name.toLowerCase().includes(l)).map(p => ({ id: p.id, title: p.name, at: p.updated, run: () => go({ n: 'project', id: p.id }) })) : [])].sort((a, b) => b.at - a.at)
  const shown = arts.filter(a => a.title.toLowerCase().includes(l) && (tpl === 'Plantilla' || KINDS.find(k => k[0] === a.kind)?.[1] === tpl))
  const newArt = (k: typeof KINDS[number]) => { setArts([{ id: uid(), title: `${k[1]} sin título`, kind: k[0], opened: 'ahora', preview: 'blank', at: Date.now() }, ...arts]); toast(`${k[1]} creado`) }
  const kindItem = (k: typeof KINDS[number]): MenuItem => ({ icon: k[2], label: k[1], tag: k[0] === 'board' ? 'Beta' : undefined, onClick: () => newArt(k) })
  // Crear de Recientes en modo chat, con las opciones de la captura. Las que CAS todavía no tiene quedan deshabilitadas.
  const createRecent = (e: React.MouseEvent<HTMLButtonElement>) => { const r = e.currentTarget.getBoundingClientRect(); openMenu({ x: r.right - 288, y: r.bottom + 8 }, [...KINDS.slice(0, 4).map(kindItem),
    { icon: 'more', label: 'Más tipos', submenuWidth: 260, items: [...KINDS.slice(4).map(kindItem), { sep: true }, { icon: 'gear2', label: 'Administrar tipos', disabled: true }] }, { sep: true },
    { icon: 'copy', label: 'Crear tu propia aplicación', disabled: true }, { icon: 'chat', label: 'Nuevo chat', onClick: () => go({ n: 'home' }, 'chat') }, { icon: 'folderPlus', label: 'Carpeta nueva', disabled: true }, { sep: true },
    { icon: 'plugin', label: 'Agregar plugins interactivos', onClick: () => go({ n: 'plugins' }) }], 288) }
  const create = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, KINDS.map(k => ({ icon: k[2], label: k[1], onClick: () => { setArts([{ id: uid(), title: `${k[1]} sin título`, kind: k[0], opened: 'ahora', preview: 'blank', at: Date.now() }, ...arts]); toast(`${k[1]} creado`) } })), 220)
  const codeFilters = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, [
    { icon: 'list', label: 'Agrupar por', trail: grp, items: ['Carpeta', 'Entorno', 'Ninguno'].map(x => ({ label: x, checked: x === grp, onClick: () => setGrp(x) })) },
    // CAS no guarda la fecha de creación de una sesión, así que ese orden queda deshabilitado.
    { icon: 'sort', label: 'Ordenar por', trail: sort, submenuWidth: 230, items: ['Última actualización', 'Fecha de creación', 'Nombre'].map(x => ({ label: x, checked: x === sort, disabled: x === 'Fecha de creación', onClick: () => setSort(x) })) },
    { icon: 'laptop', label: 'Entorno', trail: envF, items: ['Todo', ...new Set(convs.filter(c => c.kind === 'code').map(whereOf))].map(x => ({ label: x, checked: x === envF, onClick: () => setEnvF(x) })) }], 344)
  const sortMenu = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, [
    { icon: 'sort', label: 'Ordenar por', trail: 'Última apertura', items: ['Última apertura', 'Nombre', 'Creación'].map(x => ({ label: x, checked: x === 'Última apertura', onClick: () => toast('Orden: ' + x) })) },
    { sep: true }, { icon: 'checkc', label: 'Estado', trail: state, items: ['Activos', 'Archivados', 'Todos'].map(x => ({ label: x, checked: x === state, onClick: () => setState(x) })) },
    { icon: 'clock', label: 'Fecha de apertura', trail: 'Cualquier mome…', items: ['Cualquier momento', 'Hoy', 'Última semana', 'Último mes'].map(x => ({ label: x, onClick: () => toast('Fecha: ' + x) })) },
    { icon: 'users', label: 'Uso compartido', trail: 'Cualquiera', items: ['Cualquiera', 'Públicos', 'Privados'].map(x => ({ label: x, onClick: () => toast('Uso compartido: ' + x) })) },
    { icon: 'pin', label: 'Fijados', toggle: pinnedOnly, keep: true, onToggle: v => setPinnedOnly(v) }, { sep: true }, { icon: 'gear2', label: 'Administrar plantillas', onClick: () => toast('Plantillas (simulado)') }], 300)
  return <div className="scroll" ref={sc} onScroll={stick}><div className="lib">
    <div className="lhd"><h1>Tu biblioteca</h1><label className="lsearch"><Icon n="search" s={15} /><input ref={inp} placeholder="Buscar" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar en la biblioteca" /><kbd>Ctrl</kbd><kbd>F</kbd></label></div>
    <div className="lbar" ref={bar}><div className="ltabs">{['Recientes', 'Artefactos', chatMode ? 'Chats' : 'Code', 'Programadas'].map(k => <Tab key={k} cur={tab} k={k} set={setTab} />)}</div><div className="lfl">
      {tab === 'Artefactos' && <><Dd label={tpl} items={['Plantilla', ...KINDS.map(k => k[1])].map(x => ({ label: x, checked: x === tpl, on: () => setTpl(x) }))} /><Dd label={who} items={['Cualquier persona', 'Solo yo', 'Compartidos conmigo'].map(x => ({ label: x, checked: x === who, on: () => setWho(x) }))} />
        <div className="vseg"><button className={view === 'grid' ? 'on' : ''} aria-label="Cuadrícula" onClick={() => setView('grid')}><Icon n="grid" s={15} /></button><button className={view === 'list' ? 'on' : ''} aria-label="Lista" onClick={() => setView('list')}><Icon n="list" s={15} /></button></div></>}
      {tab === 'Recientes' && <><Dd label={owner === 'De cualquier persona' ? 'Cualquier persona' : owner} items={[...['De cualquier persona', 'De tu propiedad'].map(x => ({ label: x, checked: x === owner, on: () => setOwner(x) })), { label: 'Compartidos contigo', disabled: true, on: () => {} }]} />
        <Dd label={rstate} items={['Activos', 'Archivado', 'Todos'].map(x => ({ label: x, checked: x === rstate, on: () => setRstate(x) }))} /></>}
      {chatMode && tab === 'Chats' && <><Dd label={ctype === 'Todos' ? 'Tipo' : ctype} items={['Todos', 'Chats', 'Tareas de Cowork', 'Code', 'Proyectos'].map(x => ({ label: x, checked: x === ctype, disabled: x === 'Tareas de Cowork' || x === 'Code', on: () => setCtype(x) }))} />
        <Dd label={rstate} items={[...['Activos', 'Archivado', 'Todos'].map(x => ({ label: x, checked: x === rstate, on: () => setRstate(x) })), { label: 'Compartidos por ti', disabled: true, on: () => {} }]} /></>}
      {tab === 'Code' && <><Dd label={folder ?? 'Carpeta'} items={[{ label: 'Todo', on: () => setFolder(null), checked: !folder }, ...[...new Set(convs.filter(c => c.kind === 'code' && c.env).map(c => c.env!))].map(f => ({ label: f, checked: folder === f, on: () => setFolder(f) }))]} />
        <Dd label={rstate} items={['Activos', 'Archivado', 'Todos'].map(x => ({ label: x, checked: x === rstate, on: () => setRstate(x) }))} /><button className="ib" aria-label="Filtros" onClick={codeFilters}><Icon n="filter" s={16} /></button></>}
      {tab === 'Artefactos' && <button className="ib" aria-label="Filtros" onClick={sortMenu}><Icon n="filter" s={16} /></button>}
      {tab === 'Artefactos' ? <button className="btn dark lcr" onClick={create}>Crear<Icon n="chevD" s={12} /></button> : tab === 'Programadas' ? <button className="btn dark lcr" onClick={() => openModal({ k: 'newSchedule' })}>Crear</button> : chatMode && tab === 'Recientes' ? <button className="btn dark lcr" onClick={createRecent}>Crear<Icon n="chevD" s={12} /></button>
        : <button className="btn dark lcr" onClick={() => go({ n: 'home' }, chatMode ? 'chat' : 'code')}>Crear</button>}</div></div>
    {tab === 'Artefactos' && <>
      {!dismissed && <div className="lban"><div><b>Claude Design ahora está aquí</b><div>Los nuevos proyectos de Slides y Design se crean en tu Biblioteca.</div></div><button className="ib" aria-label="Cerrar aviso" onClick={() => setPref('designBanner', true)}><Icon n="x" s={16} /></button></div>}
      <div className="lcap">Crea algo nuevo</div><Tiles onMore={create} />
      {view === 'grid' ? <div className="lgrid">{shown.map(a => <Thumb key={a.id} a={a} onClick={() => open(a)} />)}</div>
        : <div className="llist">{shown.map(a => <button key={a.id} onClick={() => open(a)}><Icon n={a.kind === 'doc' ? 'file' : 'copy'} s={17} style={{ color: a.kind === 'doc' ? 'var(--blue)' : 'var(--muted)' }} /><span className="t">{a.title}</span><span className="d">Abierto {a.opened}</span><span className="g">{a.pub && <Icon n="globe" s={15} />}</span></button>)}</div>}
      {!shown.length && <div className="empty">No hay artefactos</div>}</>}
    {tab === 'Code' && <div>{groups.map(([g, cs]) => <section key={g} className="lgrp">{g && <h3>{g}</h3>}
      {(more[g] || !g ? cs : cs.slice(0, 3)).map(c => <CodeRow key={c.id} c={c} />)}
      {g && cs.length > 3 && !more[g] && <button className="lmore" onClick={() => setMore({ ...more, [g]: true })}>+{cs.length - 3} más</button>}</section>)}
      {!groups.length && <div className="empty">No hay sesiones</div>}</div>}
    {tab === 'Recientes' && <div className="rlist">{days.map(([d, rs]) => <section key={d} className="rday"><h3>{d}</h3>{rs.map(r => <RecentRow key={r.id} r={r} projects={projects} onArt={open} chat={chatMode} />)}</section>)}
      {!days.length && <div className="empty">No hay elementos recientes</div>}</div>}
    {tab === 'Chats' && <div className="clist">{chats.map(x => <ChatRow key={x.id} x={x} />)}{!chats.length && <div className="empty">No hay chats</div>}</div>}
    {tab === 'Programadas' && <div style={{ marginTop: 10 }}>{sched.map(x => <div key={x.id} className="lrow" style={{ cursor: 'default' }}><div><div className="t">{x.name}</div><div className="s">{x.when}</div></div><Toggle on={x.on} onChange={v => set(s => ({ scheduled: s.scheduled.map(y => y.id === x.id ? { ...y, on: v } : y) }))} /></div>)}{!sched.length && <div className="empty">No hay tareas programadas</div>}</div>}
  </div></div>
}
