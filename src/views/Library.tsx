import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import { Toggle } from '../components/ui'
import { createConv, getState, go, openMenu, openModal, set, setPref, toast, togglePanel, uid, updateConv, useS } from '../store'
import type { Conv } from '../types'

const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
function when(ts: number, prefix = 'Actualizado') {
  const m = (Date.now() - ts) / 60000
  if (m < 60) return `${prefix} hace ${Math.max(1, Math.floor(m))} min`
  if (m < 1440) return `${prefix} hace ${Math.floor(m / 60)} h`
  const d = Math.floor(m / 1440); if (d === 1) return `${prefix} ayer`; if (d === 2) return `${prefix} anteayer`
  const x = new Date(ts); return `${prefix} ${x.getDate()} ${MES[x.getMonth()]}`
}
type Art = { id: string; title: string; kind: string; opened: string; pub?: boolean; preview?: 'shot' | 'blank' | 'doc' }
const KINDS: [string, string, string, string, string, boolean?][] = [
  ['doc', 'Documentos', 'file', '#cfe3fb', '#2a73d9'], ['slides', 'Diapositivas', 'slideI', '#fbd9c8', '#b8481e'], ['sheet', 'Hoja de cálculo', 'table', '#cfeccd', '#1b8a3c', true],
  ['design', 'Diseño', 'palette', '#dcd6fb', '#5b45c9'], ['data', 'Datos', 'bars', '#fbd0d0', '#c42f2f'], ['board', 'Pizarra', 'shapes', '#fbd0e0', '#d6347e', true]]
const SEED: Art[] = [
  { id: 'l1', title: 'Prototipo de panel — v2.4', kind: 'design', opened: 'anteayer', preview: 'shot' }, { id: 'l2', title: 'Sistema de iconos 1.0.0', kind: 'design', opened: '10 dic', preview: 'shot' },
  { id: 'l3', title: 'Prototipo de panel — v2.3', kind: 'design', opened: '10 dic', preview: 'shot' }, { id: 'l4', title: 'Prototipo de panel — v2', kind: 'design', opened: '10 dic', preview: 'shot' },
  { id: 'l5', title: 'Prototipo de panel — v1', kind: 'design', opened: '10 dic', preview: 'shot' }, { id: 'l6', title: 'Guía de bienvenida con guion', kind: 'design', opened: '24 nov', pub: true, preview: 'blank' },
  { id: 'l7', title: 'Flujo de la página de inicio', kind: 'design', opened: '24 nov', pub: true, preview: 'blank' }, { id: 'l8', title: 'Feed v2 · Social', kind: 'design', opened: '24 nov', pub: true, preview: 'blank' },
  { id: 'l9', title: 'Planes, capacidades y promociones — diseño definitivo', kind: 'doc', opened: '24 nov', preview: 'doc' }, { id: 'l10', title: 'Revisión de diseño · Crear', kind: 'design', opened: '24 nov', pub: true, preview: 'blank' },
]
const Tab = ({ cur, k, set: s }: { cur: string; k: string; set: (k: string) => void }) => <button className={'ltab' + (cur === k ? ' on' : '')} onClick={() => s(k)}>{k}</button>
const Dd = ({ label, items }: { label: string; items: { label: string; on: () => void; checked?: boolean }[] }) =>
  <button className="ldd" onClick={e => openMenu(e.currentTarget, items.map(i => ({ label: i.label, checked: i.checked, onClick: i.on })), 220)}>{label}<Icon n="chevD" s={12} /></button>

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

function CodeRow({ c }: { c: Conv }) {
  const [menu, setMenu] = useState(false); const open = () => go({ n: 'conv', id: c.id }, 'code')
  const openRowMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation(); setMenu(true)
    const t = setInterval(() => { if (!getState().menu) { setMenu(false); clearInterval(t) } }, 150)
    openMenu(e.currentTarget, [
      { label: 'Abrir PR', kbd: 'G', onClick: () => toast('Abrir PR (simulado)') }, { label: 'Abrir en', items: ['VS Code', 'Terminal', 'Explorador de archivos'].map(x => ({ label: x, onClick: () => toast('Abrir en ' + x + ' (simulado)') })) }, { sep: true },
      { label: c.pinned ? 'Desfijar' : 'Fijar', kbd: 'P', onClick: () => updateConv(c.id, { pinned: !c.pinned }) }, { label: 'Marcar como no leído', kbd: 'U', onClick: () => toast('Marcada como no leída (simulado)') }, { label: 'Cambiar nombre', kbd: 'R', onClick: () => openModal({ k: 'rename', id: c.id, value: c.title }) }, { sep: true },
      { label: 'Bifurcar', kbd: 'F', onClick: () => { createConv('code', { title: c.title + ' (copia)', msgs: c.msgs, env: c.env }); toast('Sesión bifurcada') } }, { label: 'Más', items: [{ label: 'Copiar enlace', onClick: () => { navigator.clipboard?.writeText('https://claude.ai/code/' + c.id); toast('Enlace copiado') } }] }, { sep: true },
      { label: c.archived ? 'Desarchivar' : 'Archivar', kbd: 'A', onClick: () => updateConv(c.id, { archived: !c.archived }) }, { label: 'Eliminar', kbd: 'Retroceso', danger: true, onClick: () => openModal({ k: 'delete', id: c.id, what: 'conv' }) }], 200)
  }
  return <div className={'lrow code' + (menu ? ' on' : '')} role="button" tabIndex={0} onClick={open} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) open() }}>
    <div className="lmain"><div className="t"><span>{c.title}</span><button className="ib lmo" aria-label={'Opciones de ' + c.title} onClick={openRowMenu}><Icon n="more" s={15} /></button></div>
      <div className="s">{c.status === 'failed' ? `Fallido · ${when(c.updated, '').trim()}` : when(c.updated)} · <Icon n={c.where === 'Nube' ? 'cloud' : 'laptop'} s={13} /> {c.where ?? 'Local'}</div></div>{c.status === 'merged' && <span className="merged"><Icon n="branch" s={13} />Fusionado</span>}</div>
}

export function Library() {
  const [tab, setTab] = useState('Code'); const [view, setView] = useState<'grid' | 'list'>('grid'); const [q, setQ] = useState(''); const [arts, setArts] = useState<Art[]>(SEED)
  const [folder, setFolder] = useState<string | null>(null); const [state, setState] = useState('Activos'); const [tpl, setTpl] = useState('Plantilla'); const [who, setWho] = useState('Cualquier persona'); const [pinnedOnly, setPinnedOnly] = useState(false)
  const [more, setMore] = useState<Record<string, boolean>>({})
  const convs = useS(s => s.convs); const dismissed = useS(s => !!s.prefs.designBanner); const sched = useS(s => s.scheduled); const inp = useRef<HTMLInputElement>(null)
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); inp.current?.focus() } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  const l = q.toLowerCase()
  const open = (a: Art) => { createConv('chat', { title: a.title, msgs: [{ id: uid(), role: 'assistant', blocks: [{ t: 'text', text: 'Aquí tienes: ' + a.title }, { t: 'artifact', id: 'a3', title: a.title }] }] }); setTimeout(() => togglePanel('browser'), 50) }
  const code = convs.filter(c => c.kind === 'code' && (state === 'Todos' || (state === 'Activos') === !c.archived) && c.title.toLowerCase().includes(l) && (!folder || c.env === folder) && (!pinnedOnly || c.pinned))
  const groups = [...new Set(code.sort((a, b) => b.updated - a.updated).map(c => c.env ?? 'Sin proyecto'))].map(g => [g, code.filter(c => (c.env ?? 'Sin proyecto') === g)] as [string, Conv[]])
  const shown = arts.filter(a => a.title.toLowerCase().includes(l) && (tpl === 'Plantilla' || KINDS.find(k => k[0] === a.kind)?.[1] === tpl))
  const create = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, KINDS.map(k => ({ icon: k[2], label: k[1], onClick: () => { setArts([{ id: uid(), title: `${k[1]} sin título`, kind: k[0], opened: 'ahora', preview: 'blank' }, ...arts]); toast(`${k[1]} creado`) } })), 220)
  const sortMenu = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, tab === 'Artefactos' ? [
    { icon: 'sort', label: 'Ordenar por', trail: 'Última apertura', items: ['Última apertura', 'Nombre', 'Creación'].map(x => ({ label: x, checked: x === 'Última apertura', onClick: () => toast('Orden: ' + x) })) },
    { sep: true }, { icon: 'checkc', label: 'Estado', trail: state, items: ['Activos', 'Archivados', 'Todos'].map(x => ({ label: x, checked: x === state, onClick: () => setState(x) })) },
    { icon: 'clock', label: 'Fecha de apertura', trail: 'Cualquier mome…', items: ['Cualquier momento', 'Hoy', 'Última semana', 'Último mes'].map(x => ({ label: x, onClick: () => toast('Fecha: ' + x) })) },
    { icon: 'users', label: 'Uso compartido', trail: 'Cualquiera', items: ['Cualquiera', 'Públicos', 'Privados'].map(x => ({ label: x, onClick: () => toast('Uso compartido: ' + x) })) },
    { icon: 'pin', label: 'Fijados', toggle: pinnedOnly, keep: true, onToggle: v => setPinnedOnly(v) }, { sep: true }, { icon: 'gear2', label: 'Administrar plantillas', onClick: () => toast('Plantillas (simulado)') }] :
    [{ icon: 'sort', label: 'Ordenar por', trail: 'Actualización', items: ['Actualización', 'Nombre'].map(x => ({ label: x, checked: x === 'Actualización', onClick: () => toast('Orden: ' + x) })) }, { icon: 'checkc', label: 'Estado', trail: state, items: ['Activos', 'Archivados', 'Todos'].map(x => ({ label: x, checked: x === state, onClick: () => setState(x) })) }, { icon: 'pin', label: 'Fijados', toggle: pinnedOnly, keep: true, onToggle: v => setPinnedOnly(v) }], 300)
  return <div className="scroll"><div className="lib">
    <div className="lhd"><h1>Tu biblioteca</h1><label className="lsearch"><Icon n="search" s={15} /><input ref={inp} placeholder="Buscar" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar en la biblioteca" /><kbd>Ctrl</kbd><kbd>F</kbd></label></div>
    <div className="lbar"><div className="ltabs">{['Recientes', 'Artefactos', 'Code', 'Programadas'].map(k => <Tab key={k} cur={tab} k={k} set={setTab} />)}</div><div className="lfl">
      {tab === 'Artefactos' && <><Dd label={tpl} items={['Plantilla', ...KINDS.map(k => k[1])].map(x => ({ label: x, checked: x === tpl, on: () => setTpl(x) }))} /><Dd label={who} items={['Cualquier persona', 'Solo yo', 'Compartidos conmigo'].map(x => ({ label: x, checked: x === who, on: () => setWho(x) }))} />
        <div className="vseg"><button className={view === 'grid' ? 'on' : ''} aria-label="Cuadrícula" onClick={() => setView('grid')}><Icon n="grid" s={15} /></button><button className={view === 'list' ? 'on' : ''} aria-label="Lista" onClick={() => setView('list')}><Icon n="list" s={15} /></button></div></>}
      {tab === 'Code' && <><Dd label={folder ?? 'Carpeta'} items={[{ label: 'Todas', on: () => setFolder(null), checked: !folder }, ...[...new Set(convs.filter(c => c.kind === 'code').map(c => c.env ?? ''))].map(f => ({ label: f, checked: folder === f, on: () => setFolder(f) }))]} /><Dd label={state} items={['Activos', 'Archivados', 'Todos'].map(x => ({ label: x, checked: x === state, on: () => setState(x) }))} /></>}
      {(tab === 'Artefactos' || tab === 'Code') && <button className="ib" aria-label="Filtros" onClick={sortMenu}><Icon n="filter" s={16} /></button>}
      {tab === 'Artefactos' ? <button className="btn dark lcr" onClick={create}>Crear<Icon n="chevD" s={12} /></button> : tab === 'Programadas' ? <button className="btn dark lcr" onClick={() => openModal({ k: 'newSchedule' })}>Crear</button> : <button className="btn dark lcr" onClick={() => go({ n: 'home' }, 'code')}>Crear</button>}</div></div>
    {tab === 'Artefactos' && <>
      {!dismissed && <div className="lban"><div><b>Claude Design ahora está aquí</b><div>Los nuevos proyectos de Slides y Design se crean en tu Biblioteca.</div></div><button className="ib" aria-label="Cerrar aviso" onClick={() => setPref('designBanner', true)}><Icon n="x" s={16} /></button></div>}
      <div className="lcap">Crea algo nuevo</div><Tiles onMore={create} />
      {view === 'grid' ? <div className="lgrid">{shown.map(a => <Thumb key={a.id} a={a} onClick={() => open(a)} />)}</div>
        : <div className="llist">{shown.map(a => <button key={a.id} onClick={() => open(a)}><Icon n={a.kind === 'doc' ? 'file' : 'copy'} s={17} style={{ color: a.kind === 'doc' ? 'var(--blue)' : 'var(--muted)' }} /><span className="t">{a.title}</span><span className="d">Abierto {a.opened}</span><span className="g">{a.pub && <Icon n="globe" s={15} />}</span></button>)}</div>}
      {!shown.length && <div className="empty">No hay artefactos</div>}</>}
    {tab === 'Code' && <div>{groups.map(([g, cs]) => <section key={g} className="lgrp"><h3>{g}</h3>
      {(more[g] ? cs : cs.slice(0, 3)).map(c => <CodeRow key={c.id} c={c} />)}
      {cs.length > 3 && !more[g] && <button className="lmore" onClick={() => setMore({ ...more, [g]: true })}>+{cs.length - 3} más</button>}</section>)}
      {!groups.length && <div className="empty">No hay sesiones</div>}</div>}
    {tab === 'Recientes' && <div className="llist" style={{ marginTop: 18 }}>{[...code.slice(0, 5).map(c => ({ id: c.id, t: c.title, d: when(c.updated, 'Abierto').replace('Abierto hace', 'Hace'), icon: 'code', run: () => go({ n: 'conv', id: c.id }, 'code') })), ...arts.slice(0, 5).map(a => ({ id: a.id, t: a.title, d: 'Abierto ' + a.opened, icon: 'copy', run: () => open(a) }))].map(x => <button key={x.id} onClick={x.run}><Icon n={x.icon} s={17} style={{ color: 'var(--muted)' }} /><span className="t">{x.t}</span><span className="d">{x.d}</span><span className="g" /></button>)}</div>}
    {tab === 'Programadas' && <div style={{ marginTop: 18 }}>{sched.map(x => <div key={x.id} className="lrow" style={{ cursor: 'default' }}><div><div className="t">{x.name}</div><div className="s">{x.when}</div></div><Toggle on={x.on} onChange={v => set(s => ({ scheduled: s.scheduled.map(y => y.id === x.id ? { ...y, on: v } : y) }))} /></div>)}{!sched.length && <div className="empty">No hay tareas programadas</div>}</div>}
  </div></div>
}
