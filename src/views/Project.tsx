import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import { ModelSelector } from '../components/ModelSelector'
import { pickLocalFolder } from '../environment'
import { Markdown } from '../components/markdown/Markdown'
import { IB, Overlay, Toggle } from '../components/ui'
import { closeModal, createConv, getState, go, openMenu, openModal, panelVisible, set, toast, togglePanel, uid, updateProject, useS } from '../store'
import type { PChat, PThread, Project } from '../types'

export const COLORS: Record<string, string> = { gray: '#6b6b6b', red: '#e03c3c', orange: '#d9622b', amber: '#b8860b', green: '#1aa34a', teal: '#0f9d8a', blue: '#1f78e0', purple: '#7c5ce0', pink: '#d6458a' }
const ICONS = ['projects', 'chat', 'code', 'library', 'plugin', 'explore', 'clock', 'cube', 'laptop', 'cloud', 'github', 'branch', 'mic', 'folder', 'edit', 'lock', 'shield', 'user', 'card', 'gauge', 'palette', 'bell', 'heart', 'bag', 'monitor', 'globe', 'help', 'key', 'pin', 'filter', 'file', 'sun', 'moon', 'terminal', 'browser', 'diff', 'list', 'pen', 'refresh', 'copy', 'speaker', 'share', 'warn', 'info', 'trash', 'play', 'star', 'megaphone', 'brain', 'wrench', 'chart', 'archive']

export function PIcon({ p, s = 28 }: { p: Pick<Project, 'icon' | 'color'>; s?: number }) {
  const c = COLORS[p.color] ?? COLORS.green
  return <span style={{ width: s, height: s, borderRadius: Math.round(s / 3.5), background: c + '24', color: c, display: 'grid', placeItems: 'center', flex: 'none' }}><Icon n={p.icon} s={Math.round(s * 0.58)} /></span>
}
const proj = (id: string) => getState().projects.find(p => p.id === id)!
const addChat = (id: string, m: Omit<PChat, 'id'>) => updateProject(id, { chat: [...proj(id).chat, { id: uid(), ...m }] })
function finish(pid: string, tid: string) { const p = getState().projects.find(x => x.id === pid); if (p) updateProject(pid, { threads: p.threads.map(t => t.id === tid ? { ...t, status: 'resolved', sub: 'Completado; 0 errores', thumbs: 2 } : t) }) }
function addThread(pid: string, title: string) {
  const t: PThread = { id: uid(), title, sub: 'En curso…', status: 'running', at: Date.now(), thumbs: 0, age: 'ahora' }
  updateProject(pid, { threads: [t, ...proj(pid).threads] }); setTimeout(() => finish(pid, t.id), 5000 + Math.random() * 3000); return t
}
function openThread(p: Project, t: PThread) {
  createConv('chat', { title: t.title, projectId: p.id, ...(p.models.threads ? { model: p.models.threads, effort: p.models.effort } : {}), msgs: [{ id: uid(), role: 'assistant', blocks: [{ t: 'text', text: `**${t.title}**\n\n${t.sub}` }] }] })
}
const fmtDate = (ts: number) => new Date(ts).toLocaleString('es', { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).replace(',', ', ').replace(/(\d+) (\w+)\.? /, '$1 $2 a las ')

function Msg({ pid, m }: { pid: string; m: PChat }) {
  const [open, setOpen] = useState(false); const long = m.role === 'user' && m.text.length > 260
  return <>
    {m.date && <div className="pdate"><span>{fmtDate(m.date)}</span></div>}
    {m.role === 'user' ? <div className="pum"><div className={long && !open ? 'clip' : ''}>{m.text.split('\n').map((l, i) => <div key={i}>{l || '\u00a0'}</div>)}</div>{long && <button className="more" onClick={() => setOpen(!open)}>{open ? 'Mostrar menos' : 'Mostrar más'}</button>}</div>
      : <div className="pam"><Markdown text={m.text} />
        {m.suggest && <div className="sugg"><div className="cap">Hilos sugeridos</div>{m.suggest.items.map(it => <button key={it} disabled={m.suggest!.started} onClick={() => { addThread(pid, it); toast('Hilo iniciado') }}><span>{it}</span><Icon n="enter" s={14} /></button>)}
          <button className="go" disabled={m.suggest.started} onClick={() => { m.suggest!.items.forEach(it => addThread(pid, it)); updateProject(pid, { chat: proj(pid).chat.map(c => c.id === m.id ? { ...c, suggest: { ...c.suggest!, started: true } } : c) }); toast(`${m.suggest!.items.length} hilos iniciados`) }}>{m.suggest.started ? 'Hilos iniciados' : `Iniciar ${m.suggest.items.length} hilos`}</button></div>}
        {m.after && <Markdown text={m.after} />}</div>}
    {m.ref && <div className="pref"><span className="dots4">····</span>{m.ref}</div>}
  </>
}

export function ProjectView({ id }: { id: string }) {
  const p = useS(s => s.projects.find(x => x.id === id)); const [v, setV] = useState(''); const sc = useRef<HTMLDivElement>(null)
  const n = p?.chat.length ?? 0; const vis = useS(panelVisible)
  useEffect(() => { if (sc.current) sc.current.scrollTop = sc.current.scrollHeight }, [n, id])
  if (!p) return <div className="empty">Proyecto no encontrado</div>
  const submit = () => {
    if (!v.trim()) return; const text = v.trim(); setV(''); addChat(id, { role: 'user', text })
    setTimeout(() => { const t = addThread(id, text.slice(0, 56)); addChat(id, { role: 'assistant', text: 'Entendido. Abrí un hilo para trabajar en esto; puedes seguirlo en Hilos y te aviso cuando termine.', ref: t.title }) }, 700)
  }
  return <div className="pv">
    <div className="pv-head"><PIcon p={p} s={28} /><span className="nm">{p.name}</span>
      <button className="ib" aria-label="Opciones del proyecto" style={{ color: 'var(--muted)' }} onClick={e => openMenu(e.currentTarget, [{ icon: 'pin', label: p.pinned ? 'Desfijar' : 'Fijar', onClick: () => updateProject(id, { pinned: !p.pinned }) }, { icon: 'gear2', label: 'Configuración del proyecto', onClick: () => openModal({ k: 'projectEdit', id, s: 'General' }) }, { sep: true }, { icon: 'trash', label: 'Eliminar', danger: true, onClick: () => openModal({ k: 'delete', id, what: 'project' }) }], 240)}><Icon n="more" s={15} /></button><span className="sp" />
      <button className="ib" data-tip="Actualizaciones del proyecto" onClick={() => toast('Sin actualizaciones nuevas')}><Icon n="megaphone" s={19} /></button><button className="ib" data-tip="Configuración del proyecto" onClick={() => openModal({ k: 'projectEdit', id, s: 'General' })}><Icon n="cog" s={19} /></button>
      {!vis && <IB icon="panelR" tip="Mostrar panel lateral" kbd="Ctrl+." onClick={() => togglePanel()} tipr s={18} />}</div>
    <div className="scroll" ref={sc}><div className="pv-chat">{p.chat.map(m => <Msg key={m.id} pid={id} m={m} />)}</div></div>
    <div className="pv-comp"><div className="pbox"><button className="ib" data-tip="Adjuntar" onClick={() => toast('Archivo agregado')}><Icon n="plus" s={16} /></button>
      <input value={v} onChange={e => setV(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()} placeholder="Hazle una pregunta a Claude o inicia una tarea…" aria-label="Mensaje" />
      <button className="ib" data-tip="Dictar" onClick={() => toast('Dictado simulado')}><Icon n="mic" s={16} /></button><button className="ib" style={{ width: 16 }} aria-label="Opciones"><Icon n="chevD" s={10} /></button>
      <button className="ib" aria-label="Enviar" onClick={submit} style={{ color: v.trim() ? 'var(--fg)' : 'var(--faint)' }}><Icon n="enter" s={16} /></button></div>
      <div className="pfoot"><span>Proyecto simulado</span><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><ModelSelector className="lnk model-select" model={p.models.coord} effort={p.models.coordEffort}
        onChange={({ model, effort }) => updateProject(id, { models: { ...p.models, coord: model, coordEffort: effort } })} up /><span className="redring" style={{ margin: 0 }} /></span></div></div>
  </div>
}

function Thumb({ more }: { more?: number }) { return <div className="pth"><i /><i /><i style={{ width: '60%' }} />{more ? <b>+{more}</b> : null}</div> }

export function ProjectPanel({ id }: { id: string }) {
  const p = useS(s => s.projects.find(x => x.id === id)); const [tab, setTab] = useState('hilos'); const [extra, setExtra] = useState<string[]>([])
  const [q, setQ] = useState(''); const [col, setCol] = useState<Record<string, boolean>>({ resolved: true }); const [fq, setFq] = useState<string | null>(null); const [desc, setDesc] = useState(true); const [art, setArt] = useState(true)
  const panelW = useS(s => s.panel.w)
  if (!p) return null
  const sections: [PThread['status'], string][] = [['running', 'En curso'], ['idle', 'Inactivo'], ['resolved', 'Resuelto']]
  const tabs = [['hilos', 'Hilos', 'list'], ['ctx', 'Contexto', 'library'], ...extra.map(e => [e, e, e === 'Vista personalizada' ? 'star' : 'clock'])]
  const files = p.files.filter(f => !fq || f.name.toLowerCase().includes(fq.toLowerCase())).sort((a, b) => desc ? 0 : -1)
  return <>
    <div className="ph"><div className="ptabs">{tabs.map(([k, l, ic]) => <button key={k} className={'ptab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}><Icon n={ic} s={14} />{l}{extra.includes(k) && <span role="button" aria-label="Cerrar pestaña" onClick={e => { e.stopPropagation(); setExtra(extra.filter(x => x !== k)); setTab('hilos') }}><Icon n="x" s={11} /></span>}</button>)}
      <button className="ib" aria-label="Nueva pestaña" onClick={e => openMenu(e.currentTarget, [{ icon: 'clock', label: 'Tareas programadas', onClick: () => { if (!extra.includes('Tareas programadas')) setExtra([...extra, 'Tareas programadas']); setTab('Tareas programadas') } }, { icon: 'star', label: 'Vista personalizada', onClick: () => { if (!extra.includes('Vista personalizada')) setExtra([...extra, 'Vista personalizada']); setTab('Vista personalizada') } }], 230)}><Icon n="plus" s={16} /></button></div>
      <button className="ib ex" aria-label="Expandir panel" onClick={() => set(s => ({ panel: { ...s.panel, w: s.panel.w > 800 ? 640 : Math.min(1000, innerWidth - 420) } }))}><Icon n="expand" s={14} /></button><IB icon="panelR" tip="Ocultar panel lateral" kbd="Ctrl+." on onClick={() => togglePanel()} tipr /></div>
    <div className="pb">
      {tab === 'hilos' && <div className="pp">
        <div className="psearch"><Icon n="search" s={15} /><input placeholder="Buscar hilos" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar hilos" /><button className="ib" aria-label="Filtrar" onClick={e => openMenu(e.currentTarget, [{ label: 'Todos', checked: true }, { label: 'Solo en curso' }, { label: 'Solo resueltos' }], 180)}><Icon n="filter" s={15} /></button></div>
        <button className="psec" onClick={() => setArt(!art)}>Artefactos<Icon n={art ? 'chevD' : 'chevR'} s={11} /></button>
        {art && <div className="aw"><div className="arow">{p.artifacts.map(a => <button key={a.id} className="acard" onClick={() => toast('Artefacto: ' + a.title)}>{a.isNew && <span className="nuevo">Nuevo</span>}<div className="im"><Thumb /></div><div className="ft"><span>{a.title}</span><span>{a.age}</span></div></button>)}</div></div>}
        {sections.map(([k, l]) => { const ts = p.threads.filter(t => t.status === k && t.title.toLowerCase().includes(q.toLowerCase())); if (!ts.length) return null
          return <div key={k}><button className="psec" onClick={() => setCol({ ...col, [k]: !col[k] })}>{l} · {ts.length}<Icon n={col[k] ? 'chevR' : 'chevD'} s={11} /></button>
            {!col[k] && ts.map(t => <div key={t.id} className="th" role="button" tabIndex={0} onClick={() => openThread(p, t)} onKeyDown={e => e.key === 'Enter' && openThread(p, t)}><div className="tl">{t.status === 'running' ? <span className="spinner" /> : <Icon n={t.status === 'resolved' ? 'checkc' : 'circleDash'} s={15} style={{ color: 'var(--muted)' }} />}<div className="tt"><div>{t.title}</div><div className="sub">{t.sub}</div></div><span className="age">{t.age}</span></div>
              {t.thumbs > 0 && t.status !== 'resolved' && <div className="trow">{[0, 1, 2, 3].map(i => <Thumb key={i} more={i === 3 && t.thumbs > 4 ? t.thumbs - 3 : 0} />)}</div>}</div>)}</div> })}
        {!p.threads.length && <div className="empty">Aún no hay hilos. Pídele algo a Claude para empezar.</div>}</div>}
      {tab === 'ctx' && <div className="pp"><div className="cthd"><b>Todos los archivos</b><span className="sp" />
        <button className="ib" data-tip="Agregar archivo" onClick={() => { updateProject(id, { files: [{ id: uid(), name: 'documento.pdf', sub: 'Archivo · Chris', kind: 'file', age: 'ahora' }, ...p.files] }); toast('Archivo agregado') }}><Icon n="plus" s={16} /></button>
        <button className="ib" data-tip="Buscar" onClick={() => setFq(fq === null ? '' : null)}><Icon n="search" s={15} /></button><button className="ib" aria-label="Filtrar" onClick={e => openMenu(e.currentTarget, [{ label: 'Todo', checked: true }, { label: 'Carpetas' }, { label: 'Artefactos' }], 180)}><Icon n="filter" s={15} /></button></div>
        {fq !== null && <input className="input" autoFocus placeholder="Filtrar archivos" value={fq} onChange={e => setFq(e.target.value)} style={{ margin: '0 0 10px' }} />}
        <button className="inst" onClick={() => openModal({ k: 'projectEdit', id, s: 'General' })}><b>Instrucciones</b><span>{p.instructions || 'Indícale a Claude cómo trabajar en este proyecto.'}</span></button>
        <div className="psec2">Fijados</div><div className="dz">Arrastra un archivo aquí para fijarlo</div>
        <div className="thd"><span>Nombre</span><button onClick={() => setDesc(!desc)}>Editado <Icon n={desc ? 'chevD' : 'chevU'} s={11} /></button></div>
        <div className="frow"><Icon n="folder" s={20} style={{ color: 'var(--blue)' }} /><div className="nm"><div>{p.env.folders[p.env.defaultFolder]?.split('\\').pop() ?? 'carpeta'} <span className="pill2" style={{ marginLeft: 6 }}>Esta computadora · Predeterminada</span></div><small>Carpeta vinculada</small></div></div>
        {files.map(f => <div key={f.id} className="frow"><Icon n={f.kind === 'folder' ? 'folder' : 'file'} s={20} style={{ color: f.kind === 'folder' ? 'var(--blue)' : 'var(--muted)' }} /><div className="nm"><div>{f.name}</div><small>{f.sub}</small></div><span className="age">{f.age}</span></div>)}
        <div className="stor"><b>Almacenamiento del proyecto</b><span style={{ color: 'var(--muted)' }}>Quedan 10.7 GB</span><i><u style={{ width: '6%' }} /></i><Icon n="info" s={15} style={{ color: 'var(--muted)' }} /></div></div>}
      {tab !== 'hilos' && tab !== 'ctx' && <div className="empty" style={{ paddingTop: 80 }}>{tab}<br /><small>Aún no hay nada configurado.</small></div>}
    </div></>
}

function Sel({ value, items }: { value: string; items: { label: string; on: () => void; checked?: boolean }[] }) {
  return <button className="psel" onClick={e => openMenu(e.currentTarget, items.map(i => ({ label: i.label, checked: i.checked, onClick: i.on })), 260)}>{value}<Icon n="chevD" s={14} /></button>
}
const Line = ({ t, d, children }: { t: string; d?: string; children?: React.ReactNode }) => <div className="setrow"><div className="tx">{t}{d && <small>{d}</small>}</div>{children}</div>

export function ProjectSettings({ id, section }: { id: string; section: string }) {
  const defaults = useS(s => s.defaults)
  const p = useS(s => s.projects.find(x => x.id === id)); const [pick, setPick] = useState(false); const [iq, setIq] = useState(''); const [mem, setMem] = useState('')
  if (!p) return null
  const up = (x: Partial<Project>) => updateProject(id, x)

  const nav: [string, string][] = [['General', 'gear2'], ['Notificaciones', 'bell'], ['Memoria', 'brain'], ['Entorno', 'cloud'], ['Uso', 'chart'], ['Avanzada', 'wrench']]
  const body: Record<string, React.ReactNode> = {
    General: <><h3>General</h3><div style={{ color: 'var(--muted)', marginBottom: 14 }}>Eres la única persona en este proyecto.</div>
      <Line t="Nombre e icono"><div style={{ position: 'relative' }}><div className="namebox"><button className="iconbtn" aria-label="Elegir icono" onClick={() => setPick(!pick)}><PIcon p={p} s={28} /></button><input value={p.name} onChange={e => up({ name: e.target.value })} aria-label="Nombre del proyecto" /></div>
        {pick && <div className="picker"><div className="ps"><Icon n="search" s={16} /><input autoFocus placeholder="Buscar iconos" value={iq} onChange={e => setIq(e.target.value)} /></div>
          <div className="pgrid">{ICONS.filter(i => i.includes(iq.toLowerCase())).map(i => <button key={i} className={p.icon === i ? 'on' : ''} style={{ color: COLORS[p.color] }} aria-label={i} onClick={() => up({ icon: i })}><Icon n={i} s={18} /></button>)}</div>
          <div className="pcol">{[['', 'none'], ...Object.entries(COLORS)].map(([k, c]) => <button key={k || 'none'} className={p.color === k ? 'on' : ''} aria-label={k || 'sin color'} style={{ background: k ? c : 'linear-gradient(135deg,#fff 46%,#999 47%,#999 53%,#fff 54%)' }} onClick={() => up({ color: k || 'gray' })} />)}</div>
          <button className="prst" onClick={() => { up({ icon: 'projects', color: 'green' }); setPick(false) }}><Icon n="circleDash" s={16} />Restablecer ícono y color</button></div>}</div></Line>
      <div style={{ margin: '16px 0 4px' }}>Instrucciones del proyecto</div><div style={{ color: 'var(--muted)', marginBottom: 10 }}>Instrucciones y reglas que escribes y que cada hilo nuevo lee y sigue.</div>
      <textarea className="input" style={{ minHeight: 150 }} maxLength={32768} placeholder="Pensar paso a paso y mostrar el razonamiento para problemas complejos. Usar ejemplos específicos." value={p.instructions} onChange={e => up({ instructions: e.target.value })} />
      <div style={{ textAlign: 'right', color: 'var(--muted)', margin: '10px 0 24px' }}>{p.instructions.length} / 32,768</div>
      <h3>Modelos</h3>
      <Line t="Coordinador"><button className="lnk" onClick={() => up({ models: { ...p.models, coord: defaults.model, coordEffort: defaults.effort } })}>Usar valor predeterminado</button><ModelSelector className="dd model-select" model={p.models.coord} effort={p.models.coordEffort}
        onChange={({ model, effort }) => up({ models: { ...p.models, coord: model, coordEffort: effort } })} /></Line>
      <Line t="Hilos"><ModelSelector className="dd model-select" model={p.models.threads} effort={p.models.effort}
        onChange={({ model, effort }) => up({ models: { ...p.models, threads: model, effort } })} /></Line>
      <Line t="Continuar los hilos automáticamente cuando se restablezcan los límites de uso"><Toggle on={p.autoContinue} onChange={v => up({ autoContinue: v })} /></Line>
      <Line t="Archivar proyecto"><button className="btn" onClick={() => { up({ archived: true }); closeModal(); go({ n: 'projects' }); toast('Proyecto archivado') }}><Icon n="archive" s={15} />Archivar</button></Line>
      <h3 className="sec2">Zona de peligro</h3><Line t="Eliminar proyecto" d="Quita este proyecto y todos sus hilos de Claude. Esta acción no se puede deshacer."><button className="btn danger" style={{ background: 'rgba(201,58,58,.12)' }} onClick={() => openModal({ k: 'delete', id, what: 'project' })}><Icon n="trash" s={15} />Eliminar</button></Line></>,
    Notificaciones: <><h3>Notificaciones</h3><Line t="Cuando un hilo termina"><Toggle on={p.notif.done} onChange={v => up({ notif: { ...p.notif, done: v } })} /></Line><Line t="Cuando un hilo necesita tu atención"><Toggle on={p.notif.attention} onChange={v => up({ notif: { ...p.notif, attention: v } })} /></Line></>,
    Memoria: <><h3>Memoria</h3><div style={{ margin: '18px 0 4px' }}>Objetivo inicial</div><div style={{ color: 'var(--muted)', marginBottom: 10 }}>Lo que este proyecto se propuso hacer. Para indicarle a Claude cómo trabajar, usa las instrucciones del proyecto en General.</div>
      <textarea className="input" style={{ minHeight: 220 }} maxLength={8000} value={p.goal} onChange={e => up({ goal: e.target.value })} /><div style={{ textAlign: 'right', color: 'var(--muted)', margin: '8px 0 22px' }}>{p.goal.length} / 8,000</div>
      <Line t="Memoria automática" d="Notas que Claude escribe para sí mismo mientras trabaja en este proyecto."><Toggle on={p.autoMemory} onChange={v => up({ autoMemory: v })} /></Line>
      <div style={{ fontWeight: 600, margin: '14px 0 6px' }}>Lee cada hilo</div><div className="setrow"><u>MEMORY.md</u><span className="sp" style={{ textAlign: 'center', color: 'var(--muted)' }}>{p.name}</span><span style={{ color: 'var(--muted)' }}>Última actualización…</span></div>
      <div className="pbox" style={{ marginTop: 24 }}><input placeholder="Dile a Claude qué cambiar o eliminar" value={mem} onChange={e => setMem(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && mem.trim()) { setMem(''); toast('Memoria actualizada') } }} /><button className="ib" aria-label="Enviar" onClick={() => { if (mem.trim()) { setMem(''); toast('Memoria actualizada') } }}><Icon n="up2" s={16} /></button></div></>,
    Entorno: <><h3>Entorno</h3><div className="setrow" style={{ border: 0 }}><b className="tx" style={{ fontSize: 15 }}>Entorno de nube <Icon n="help" s={15} style={{ verticalAlign: -2 }} /></b><Sel value={p.env.cloud} items={['Default', 'Python 3.12', 'Node 22'].map(x => ({ label: x, checked: x === p.env.cloud, on: () => up({ env: { ...p.env, cloud: x } }) }))} /><button className="btn" onClick={() => toast('Editor de entornos (simulado)')}>Editar</button></div>
      <div className="envbox"><div className="envh"><span style={{ color: 'var(--muted)' }}>Repositorios en cada hilo</span><button className="agr" onClick={() => up({ env: { ...p.env, repos: [...p.env.repos, 'org/repo-' + (p.env.repos.length + 1)] } })}><Icon n="plus" s={15} />Agregar</button></div>{p.env.repos.map(r => <div key={r} className="envr"><Icon n="github" s={16} />{r}<span className="sp" /><button className="ib" aria-label="Quitar" onClick={() => up({ env: { ...p.env, repos: p.env.repos.filter(x => x !== r) } })}><Icon n="x" s={13} /></button></div>)}</div>
      <div className="setrow" style={{ border: 0, marginTop: 26 }}><b className="tx" style={{ fontSize: 15 }}>Tu computadora</b><Sel value={p.env.local ? 'Activado' : 'Desactivado'} items={[{ label: 'Activado', checked: p.env.local, on: () => up({ env: { ...p.env, local: true } }) }, { label: 'Desactivado', checked: !p.env.local, on: () => up({ env: { ...p.env, local: false } }) }]} /></div>
      <div className="envbox"><div className="envh"><span style={{ color: 'var(--muted)' }}>Carpetas vinculadas (herramientas pendientes)</span><button className="agr" onClick={async () => {
        const selected = await pickLocalFolder(true)
        const current = getState().projects.find(project => project.id === id)
        if (selected && current && !current.env.folders.includes(selected.path)) {
          up({ env: { ...current.env, folders: [...current.env.folders, selected.path] } })
        }
      }}>Agregar<Icon n="chevD" s={14} /></button></div>
        {p.env.folders.map((f, i) => <div key={f} className="envr"><Icon n="folder" s={16} /><code>{f}</code><span className="sp" />{i === p.env.defaultFolder && <span className="defp">Predeterminada</span>}<button className="ib" aria-label="Opciones" onClick={e => openMenu(e.currentTarget, [{ label: 'Hacer predeterminada', onClick: () => up({ env: { ...p.env, defaultFolder: i } }) }, { label: 'Quitar', danger: true, onClick: () => up({ env: { ...p.env, folders: p.env.folders.filter((_, k) => k !== i), defaultFolder: 0 } }) }], 200)}><Icon n="more" s={16} /></button></div>)}</div></>,
    Uso: <><h3>Uso</h3><Line t="Uso de este proyecto" d="Tokens consumidos por el coordinador y los hilos esta semana."><span>4%</span></Line><div className="bar blue"><i style={{ width: '4%' }} /></div></>,
    Avanzada: <><h3>Avanzada</h3><Line t="Duplicar proyecto"><button className="btn" onClick={() => { const c = { ...p, id: uid(), name: p.name + ' (copia)', pinned: false, updated: Date.now() }; set(s => ({ projects: [c, ...s.projects] })); toast('Proyecto duplicado') }}>Duplicar</button></Line><Line t="Exportar proyecto"><button className="btn" onClick={() => toast('Exportación simulada')}>Exportar</button></Line></>,
  }
  const cur = body[section] ? section : 'General'
  return <Overlay><div className="modal setm psm" role="dialog" aria-label="Configuración del proyecto"><div className="hd"><span>Configuración del proyecto</span><button className="ib" aria-label="Cerrar" onClick={closeModal}><Icon n="x" s={16} /></button></div>
    <div className="bd"><nav className="snav" style={{ width: 215 }}>{nav.map(([n, ic]) => <button key={n} className={'row' + (n === cur ? ' on' : '')} onClick={() => { setPick(false); openModal({ k: 'projectEdit', id, s: n }) }}><Icon n={ic} s={16} /><span>{n}</span></button>)}</nav>
      <div className="scont" onMouseDown={e => { if (pick && !(e.target as HTMLElement).closest('.picker,.iconbtn')) setPick(false) }}>{body[cur]}</div></div></div></Overlay>
}
