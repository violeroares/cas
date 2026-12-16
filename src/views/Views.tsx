import { modelMenu } from '../components/Composer'
import { ContextMeter } from '../components/Context'
import { useEffect, useRef, useState } from 'react'
import { CasLogo, DuetFace, Icon } from '../icons'
import { ARTIFACTS, MODELS, PLUGINS } from '../data'
import { Composer } from '../components/Composer'
import { convMenu } from '../components/Shell'
import { Toggle, ago, md } from '../components/ui'
import { createConv, go, openMenu, openModal, send, set, stop, toast, togglePanel, updateConv, updateProject, useS } from '../store'
import type { Block, Conv, Kind } from '../types'
import { PIcon } from './Project'
export { Library } from './Library'

function Home({ kind, greet, ph }: { kind: Kind; greet: React.ReactNode; ph: string }) {
  const [loc, setLoc] = useState<any>({})
  const user = useS(s => s.prefs)
  const submit = (t: string, imgs?: string[]) => { const id = createConv(kind, kind === 'duet' ? { folder: loc.folder ?? 'C:\\Users\\chris\\Documents', ...loc } : { ...loc }); setTimeout(() => send(id, t, imgs), 30) }
  return <div className="home"><div className="spacer" /><div className="col">
    <div className="greet">{greet}</div>
    <Composer kind={kind} draftKey={'home-' + kind} home placeholder={ph} onSubmit={submit} local={loc} setLocal={p => setLoc({ ...loc, ...p })} />
    {kind === 'code' && <div className="links"><button onClick={() => toast('GitHub conectado (simulado)')}><Icon n="github" s={16} />Conectar GitHub</button><button onClick={() => toast('Trabajo continuado')}><Icon n="play" s={14} />Continuar trabajo sin confirmar</button></div>}
    {kind === 'chat' && <div className="arts"><div className="hd"><span>Artefactos recientes</span><button onClick={() => go({ n: 'library' })}>Ver todo</button></div>
      <div className="artgrid">{ARTIFACTS.map(a => <button key={a.id} className="artc" onClick={() => { go({ n: 'library' }) }}><div className="th"><i /></div><div className="ft"><span>{a.title}</span><span>{a.date}</span></div></button>)}</div></div>}
  </div><div className="spacer b" /></div>
}
export const ChatHome = () => <Home kind="chat" ph="¿Cómo puedo ayudarte hoy?" greet={<><CasLogo s={40} />Buenas tardes, Chris</>} />
export const CodeHome = () => <Home kind="code" ph="Describe una tarea o haz una pregunta" greet={<><CasLogo s={40} />¿Qué sigue, Chris?</>} />
export const DuetHome = () => <Home kind="duet" ph="Describe una tarea o elige una carpeta" greet={<><CasLogo s={40} />¿Sobre qué reflexionamos?</>} />

function BlockView({ b, cid, mid, last, idx }: { b: Block; cid: string; mid: string; last: boolean; idx: number }) {
  const [open, setOpen] = useState(false)
  switch (b.t) {
    case 'text': return <div>{md(b.text)}</div>
    case 'thinking': return <div><button className="line" onClick={() => setOpen(!open)}>{b.done ? 'Razonamiento' : 'Pensando…'}<Icon n={open ? 'chevD' : 'chevR'} s={11} /></button>{open && <div className="lineb">{b.text}</div>}</div>
    case 'tool': return <div><button className="line" onClick={() => setOpen(!open)}>{b.status === 'run' ? <span className="spinner" /> : null}{b.status === 'run' ? 'Ejecutando ' : 'Usó '}{b.name}{b.arg && ` (${b.arg})`}<Icon n={open ? 'chevD' : 'chevR'} s={11} /></button>{open && b.out && <div className="lineb" style={{ fontFamily: 'var(--mono)', fontSize: 12.5 }}>{b.out}</div>}</div>
    case 'todos': return <div className="todo">{b.items.map((i, k) => <div key={k} className={'td' + (i.done ? ' done' : '')}><span className={'bx' + (i.done ? ' on' : '')}>{i.done && <Icon n="check" s={11} />}</span><span>{i.text}</span></div>)}</div>
    case 'diff': return <button className="diffc" onClick={() => togglePanel('changes')}><Icon n="file" s={14} />{b.file}<span className="sp" /><span className="add">+{b.add}</span><span className="del">−{b.del}</span></button>
    case 'perm': return <div className="perm"><Icon n="lock" s={16} /><span className="sp">{b.state ? (b.state === 'allowed' ? 'Permitido' : 'Denegado') + ': ' : 'Claude quiere usar '}<b>{b.tool}</b> <span className="gray" style={{ color: 'var(--muted)' }}>{b.arg}</span></span>
      {!b.state && <><button className="btn" onClick={() => patchPerm(cid, mid, idx, 'denied')}>Denegar</button><button className="btn dark" onClick={() => patchPerm(cid, mid, idx, 'allowed')}>Permitir</button></>}</div>
    case 'artifact': return <button className="artcard" onClick={() => togglePanel('browser')}><Icon n="file" s={18} /><span className="sp">{b.title}<br /><small style={{ color: 'var(--muted)' }}>Artefacto · clic para abrir</small></span><Icon n="chevR" s={14} /></button>
  }
}
function patchPerm(cid: string, mid: string, idx: number, state: 'allowed' | 'denied') {
  set(s => ({ convs: s.convs.map(c => c.id !== cid ? c : { ...c, msgs: c.msgs.map(m => m.id !== mid ? m : { ...m, blocks: m.blocks.map((b, i) => i === idx && b.t === 'perm' ? { ...b, state } : b) }) }) }))
}
export function ConvView({ id }: { id: string }) {
  const c = useS(s => s.convs.find(x => x.id === id)); const busy = useS(s => !!s.running[id]); const w = useS(s => s.prefs.width); const scrollSend = useS(s => s.prefs.scrollSend)
  const sc = useRef<HTMLDivElement>(null); const nmsgs = c?.msgs.length ?? 0
  useEffect(() => { if (sc.current && scrollSend) sc.current.scrollTop = sc.current.scrollHeight }, [nmsgs, id, busy])
  useEffect(() => { const t = setInterval(() => { if (busy && sc.current) { const e = sc.current; if (e.scrollHeight - e.scrollTop - e.clientHeight < 140) e.scrollTop = e.scrollHeight } }, 200); return () => clearInterval(t) }, [busy])
  if (!c) return <div className="empty">Conversación no encontrada</div>
  const model = MODELS.find(m => m.id === c.model) ?? MODELS[1]
  return <>
    <div className={'scroll' + (w === 'Ancho' ? ' conv-wide' : '')} ref={sc}><div className="convo">
      {c.msgs.length === 0 && <div className="empty">Sesión vacía. Describe una tarea para empezar.</div>}
      {c.msgs.map((m, mi) => m.role === 'user' ? <div key={m.id} className="um">{m.images && <div className="um-imgs">{m.images.map((u, i) => <img key={i} src={u} alt="Imagen adjunta" />)}</div>}{(m.blocks[0] as any).text}</div> :
        <div key={m.id} className="am">{m.blocks.map((b, i) => <BlockView key={i} b={b} cid={id} mid={m.id} last={mi === c.msgs.length - 1} idx={i} />)}
          {m.blocks.length === 0 && <span className="spinner" />}
          {!(busy && mi === c.msgs.length - 1) && <div className="acts"><button className="ib" data-tip="Copiar" onClick={() => { navigator.clipboard?.writeText(m.blocks.filter(b => b.t === 'text').map((b: any) => b.text).join('\n')); toast('Copiado') }}><Icon n="copy" s={15} /></button><button className="ib" data-tip="Leer en voz alta" onClick={() => toast('Lectura simulada')}><Icon n="speaker" s={15} /></button><button className="ib" data-tip="Buena respuesta" onClick={() => toast('Gracias por tus comentarios')}><Icon n="thumbUp" s={15} /></button><button className="ib" data-tip="Mala respuesta" onClick={() => openModal({ k: 'feedback' })}><Icon n="thumbDown" s={15} /></button><button className="ib" data-tip="Reintentar" onClick={() => { const um = c.msgs[mi - 1]; if (um) { updateConv(id, { msgs: c.msgs.slice(0, mi - 1) }); setTimeout(() => send(id, (um.blocks[0] as any).text), 20) } }}><Icon n="retry" s={15} /></button></div>}
        </div>)}
    </div></div>
    <div className="reply"><Composer kind={c.kind} conv={c} draftKey={id} placeholder={c.kind === 'code' ? 'Escribe / para comandos' : 'Responder'} busy={busy} onSubmit={(t, imgs) => send(id, t, imgs)} />
      <div className="foot">{c.kind === 'code' ? <span className="fl"><span><Icon n="folder" s={15} />{c.env ?? 'proyecto'}</span><span><Icon n={c.where === 'Nube' ? 'cloud' : 'laptop'} s={15} />{c.where ?? 'Local'}</span><span><Icon n="branch" s={15} />{c.branch ?? 'main'}</span></span> : <span>Claude es una IA y puede cometer errores.</span>}<span className="r"><button onClick={e => openMenu(e.currentTarget, modelMenu(() => ({ model: c.model ?? model.id, effort: c.effort ?? 'Medio' }), p => updateConv(id, p)), 340, true)}>{model.name} <span className="m" style={{ color: 'var(--muted)' }}>{c.effort ?? 'Medio'}</span></button>{c.kind === 'code' ? <ContextMeter cid={id} /> : <span className="m" style={{ color: 'var(--muted)' }}>{c.perm === 'Manual' ? 'Manual' : c.perm ?? 'Automático'}</span>}</span></div></div></>
}

export function Projects() {
  const ps = useS(s => s.projects); const [q, setQ] = useState(''); const [sr, setSr] = useState(false); const [sort, setSort] = useState('Actividad')
  const list = ps.filter(p => !p.archived && p.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => sort === 'Nombre' ? a.name.localeCompare(b.name) : b.updated - a.updated)
  return <div className="scroll"><div className="page"><div className="phd"><h1>Proyectos</h1>
    {sr ? <input className="input" style={{ width: 200 }} autoFocus placeholder="Buscar proyectos" value={q} onChange={e => setQ(e.target.value)} onBlur={() => !q && setSr(false)} /> : <button className="ib" aria-label="Buscar" onClick={() => setSr(true)}><Icon n="search" s={16} /></button>}
    <button className="ib" aria-label="Ordenar" onClick={e => openMenu(e.currentTarget, ['Actividad', 'Nombre'].map(x => ({ label: x, checked: x === sort, onClick: () => setSort(x) })), 180)}><Icon n="sort" s={16} /></button>
    <button className="btn dark" onClick={() => openModal({ k: 'newProject' })}>Nuevo proyecto</button></div>
    {list.map(p => <div key={p.id} className="pcard" role="button" tabIndex={0} onClick={() => go({ n: 'project', id: p.id })} onKeyDown={e => e.key === 'Enter' && go({ n: 'project', id: p.id })}><PIcon p={p} s={38} /><div className="nm"><div>{p.name}</div><div>Actualizado {ago(p.updated)}</div></div>
      <div className="acts2"><button className="ib pinb" data-tip={p.pinned ? 'Desfijar' : 'Fijar'} onClick={e => { e.stopPropagation(); updateProject(p.id, { pinned: !p.pinned }) }}><Icon n={p.pinned ? 'pinFill' : 'pin'} s={14} /></button>
        <button className="ib" aria-label="Más" onClick={e => { e.stopPropagation(); openMenu(e.currentTarget, [{ label: 'Editar', onClick: () => openModal({ k: 'projectEdit', id: p.id }) }, { label: 'Eliminar', danger: true, onClick: () => openModal({ k: 'delete', id: p.id, what: 'project' }) }], 180) }}><Icon n="more" s={16} /></button></div></div>)}
    {list.length === 0 && <div className="empty">No hay proyectos</div>}</div></div>
}
export function Plugins() {
  const pl = useS(s => s.plugins); const [q, setQ] = useState(''); const [cat, setCat] = useState('Todos')
  const cats = ['Todos', ...Array.from(new Set(PLUGINS.map(p => p.cat)))]
  return <div className="scroll"><div className="page wide"><div className="phd"><h1>Plugins</h1></div>
    <input className="input" placeholder="Buscar plugins" value={q} onChange={e => setQ(e.target.value)} style={{ marginBottom: 14 }} />
    <div className="tabs">{cats.map(t => <button key={t} className={t === cat ? 'on' : ''} onClick={() => setCat(t)}>{t}</button>)}</div>
    <div className="cards">{pl.filter(p => (cat === 'Todos' || p.cat === cat) && p.name.toLowerCase().includes(q.toLowerCase())).map(p => <div key={p.id} className="cardx"><div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><b className="sp">{p.name}</b><Toggle on={p.on} onChange={v => set(s => ({ plugins: s.plugins.map(x => x.id === p.id ? { ...x, on: v } : x) }))} /></div><span style={{ color: 'var(--muted)' }}>{p.desc}</span><span className="badge" style={{ width: 'fit-content', marginLeft: 0 }}>{p.cat}</span></div>)}</div></div></div>
}
export function Explore() {
  return <div className="scroll"><div className="page wide"><div className="phd"><h1>Explorar</h1></div><div className="cards">{['Redactar un correo difícil', 'Planificar un viaje', 'Aprender un tema nuevo', 'Depurar código', 'Resumir un documento', 'Preparar una entrevista'].map(t => <button key={t} className="cardx click" onClick={() => { const cid = createConv('chat'); setTimeout(() => send(cid, t), 30) }}><b>{t}</b><span style={{ color: 'var(--muted)' }}>Prueba esta idea con Claude</span></button>)}</div></div></div>
}
export function Scheduled() {
  const sc = useS(s => s.scheduled)
  return <div className="scroll"><div className="page"><div className="phd"><h1>Programadas</h1><button className="btn dark" onClick={() => openModal({ k: 'newSchedule' })}>Nueva tarea</button></div>
    {sc.map(x => <div key={x.id} className="pcard"><span className="ico"><Icon n="clock" s={18} /></span><div className="nm"><div>{x.name}</div><div>{x.when}</div></div><Toggle on={x.on} onChange={v => set(s => ({ scheduled: s.scheduled.map(y => y.id === x.id ? { ...y, on: v } : y) }))} /><button className="ib" aria-label="Eliminar" onClick={() => set(s => ({ scheduled: s.scheduled.filter(y => y.id !== x.id) }))}><Icon n="trash" s={15} /></button></div>)}
    {!sc.length && <div className="empty">No hay tareas programadas</div>}</div></div>
}
