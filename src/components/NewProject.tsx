import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from '../icons'
import { closeMenu, closeModal, createProject, getState, openMenu, set, toast, uid, useS } from '../store'
import type { MenuItem, PFile } from '../types'
import { Overlay } from './ui'
import './new-project.css'

// Modal "Nuevo proyecto" con el menú Contexto del botón + (referencia: Claude Desktop).
//
// Seguridad: "Vincular carpeta local" solo usa el diálogo nativo existente (dialog:folder) y guarda la ruta elegida en el
// entorno del proyecto, igual que Configuración del proyecto > Entorno. No se agregan permisos ni lecturas del sistema de
// archivos. Los archivos y carpetas subidos se registran por nombre y tamaño; su contenido no se lee ni se copia.

type CtxKind = 'repo' | 'file' | 'folder' | 'local' | 'artifact'
interface CtxItem { id: string; kind: CtxKind; name: string; sub: string; value: string }
type Layer = null | 'folder' | 'artifacts'

const ICON: Record<CtxKind, string> = { repo: 'fork', file: 'file', folder: 'folder', local: 'folderLink', artifact: 'copy' }
const MENU_W = 214
const REPO_W = 292
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const LINK = /^https?:\/\/\S+$/i
const desktop = () => (window as Window & { desktop?: { pickFolder?: () => Promise<string | null> } }).desktop

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.0', '')} MB`
}
const count = (n: number) => n === 1 ? '1 archivo' : `${n} archivos`
const basename = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path

function toProjectFile(item: CtxItem): PFile {
  const kind = item.kind === 'artifact' ? 'artifact' : item.kind === 'folder' ? 'folder' : 'file'
  return { id: uid(), name: item.name, sub: item.sub, kind, age: 'ahora' }
}

export function NewProject() {
  const [n, setN] = useState(''); const [d, setD] = useState(''); const [items, setItems] = useState<CtxItem[]>([])
  const [layer, setLayer] = useState<Layer>(null); const [repoOpen, setRepoOpen] = useState(false); const [over, setOver] = useState(false)
  const plus = useRef<HTMLButtonElement>(null); const filesInput = useRef<HTMLInputElement>(null); const dirInput = useRef<HTMLInputElement>(null)
  const menuOpen = useS(s => !!s.menu && s.menu.anchor === plus.current && !!plus.current)

  const add = (next: Omit<CtxItem, 'id'>[]) => setItems(prev => {
    const fresh = next.filter(x => !prev.some(p => p.kind === x.kind && p.value === x.value))
    return [...prev, ...fresh.map(x => ({ ...x, id: uid() }))]
  })
  const remove = (id: string) => setItems(prev => prev.filter(x => x.id !== id))
  const backToPlus = () => requestAnimationFrame(() => plus.current?.focus())
  const closeLayer = () => { setLayer(null); backToPlus() }

  const create = () => {
    if (!n.trim()) return
    const of = (k: CtxKind) => items.filter(x => x.kind === k)
    createProject(n, d, items.length ? {
      repos: of('repo').map(x => x.value), folders: of('local').map(x => x.value),
      files: items.filter(x => x.kind === 'file' || x.kind === 'folder' || x.kind === 'artifact').map(toProjectFile),
    } : undefined)
    closeModal()
  }

  const fromFiles = (list: FileList | null) => {
    if (!list?.length) return
    add([...list].map(f => ({ kind: 'file' as const, name: f.name, sub: 'Archivo · ' + size(f.size), value: f.name + ':' + f.size + ':' + f.lastModified })))
  }
  const fromFolder = (list: FileList | null) => {
    if (!list?.length) return
    const groups = new Map<string, { files: number; bytes: number }>()
    for (const f of list) {
      const top = (f.webkitRelativePath || f.name).split('/')[0]
      const g = groups.get(top) ?? { files: 0, bytes: 0 }; g.files++; g.bytes += f.size; groups.set(top, g)
    }
    add([...groups].map(([name, g]) => ({ kind: 'folder' as const, name, sub: `Carpeta · ${count(g.files)} · ${size(g.bytes)}`, value: name + ':' + g.files + ':' + g.bytes })))
  }
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault(); setOver(false)
    const next: Omit<CtxItem, 'id'>[] = []
    for (const it of [...e.dataTransfer.items]) {
      if (it.kind !== 'file') continue
      const entry = it.webkitGetAsEntry?.()
      if (entry?.isDirectory) { next.push({ kind: 'folder', name: entry.name, sub: 'Carpeta', value: entry.fullPath || entry.name }); continue }
      const f = it.getAsFile(); if (f) next.push({ kind: 'file', name: f.name, sub: 'Archivo · ' + size(f.size), value: f.name + ':' + f.size + ':' + f.lastModified })
    }
    if (next.length) add(next)
  }

  const pickLocal = async () => {
    setLayer(null)
    const pick = desktop()?.pickFolder
    if (!pick) { toast('Vincular una carpeta local requiere la app de escritorio de CAS.'); backToPlus(); return }
    const path = await pick().catch(() => null)
    backToPlus()
    if (path) add([{ kind: 'local', name: basename(path), sub: path, value: path }])
  }

  const menu = () => {
    const el = plus.current; if (!el) return
    if (menuOpen) { closeMenu(); return }
    const items: MenuItem[] = [
      { icon: 'fork', label: 'Agregar repositorio', onClick: () => setRepoOpen(true) },
      { icon: 'file', label: 'Subir archivos', onClick: () => filesInput.current?.click() },
      { icon: 'folder', label: 'Subir carpeta', onClick: () => dirInput.current?.click() },
      { icon: 'folderLink', label: 'Vincular carpeta local', onClick: () => setLayer('folder') },
      { icon: 'copy', label: 'Agregar artefacto', onClick: () => setLayer('artifacts') },
    ]
    openMenu(el, items, MENU_W)
    const r = el.getBoundingClientRect()
    set(s => s.menu?.anchor === el ? { menu: { ...s.menu, x: Math.max(8, r.right - MENU_W) } } : {})
  }

  // Escape cierra primero lo que está encima: menú, selector de repositorios o diálogo interno.
  const onClose = () => {
    if (getState().menu) return
    if (repoOpen) { setRepoOpen(false); backToPlus(); return }
    if (layer) { closeLayer(); return }
    closeModal()
  }

  return <Overlay onClose={onClose}>
    <div className="modal mdl" style={{ width: 'min(484px,100%)' }} role="dialog" aria-label="Nuevo proyecto" aria-hidden={layer ? true : undefined}><div className="hr"><h2>Nuevo proyecto</h2><button className="ib" onClick={closeModal} aria-label="Cerrar"><Icon n="x" s={16} /></button></div>
      <label className="lab">Nombre<div style={{ position: 'relative' }}><span style={{ position: 'absolute', left: 8, top: 7, width: 24, height: 24, borderRadius: 6, background: 'var(--hover)', display: 'grid', placeItems: 'center' }}><Icon n="projects" s={14} /></span><input className="input" style={{ paddingLeft: 44, background: 'var(--main)', border: '1px solid var(--toggle)', height: 40 }} autoFocus placeholder="Rendimiento de la API" value={n} onChange={e => setN(e.target.value)} onKeyDown={e => e.key === 'Enter' && create()} /></div></label>
      <label className="lab">¿En qué quieres trabajar?<small> (opcional)</small><textarea className="input" placeholder="Finalizar el plan de lanzamiento del Q3" value={d} onChange={e => setD(e.target.value)} /></label>
      <div className={'ctxbox' + (over ? ' np-over' : '')} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }} onDrop={onDrop}>
        <div style={{ display: 'flex', alignItems: 'center' }}><span style={{ flex: 1 }}><b style={{ fontWeight: 600 }}>Contexto</b> <span style={{ color: 'var(--muted)' }}>(opcional)</span></span><button ref={plus} className={'ib' + (menuOpen || repoOpen ? ' on' : '')} aria-label="Agregar contexto" aria-haspopup="menu" aria-expanded={menuOpen} onClick={menu}><Icon n="plus" s={16} /></button></div>
        {items.length ? <ul className="np-items" aria-label="Contexto agregado">{items.map(x => <li key={x.id} className="np-item"><Icon n={ICON[x.kind]} s={16} /><span className="np-tx"><span className="np-nm">{x.name}</span><span className="np-sub" title={x.sub}>{x.sub}</span></span><button className="ib" aria-label={'Quitar ' + x.name} onClick={() => remove(x.id)}><Icon n="x" s={13} /></button></li>)}</ul>
          : <div className="e">Arrastra archivos o carpetas, o agrégalos manualmente</div>}
        <input ref={filesInput} type="file" multiple hidden onChange={e => { fromFiles(e.target.files); e.target.value = '' }} />
        <input ref={dirInput} type="file" hidden {...{ webkitdirectory: '' }} onChange={e => { fromFolder(e.target.files); e.target.value = '' }} />
      </div>
      <div className="acts3"><button className="btn" onClick={closeModal}>Cancelar</button><button className="btn dark" disabled={!n.trim()} onClick={create}>Crear proyecto</button></div></div>
    {repoOpen && plus.current && <RepoPicker anchor={plus.current} added={items.filter(x => x.kind === 'repo').map(x => x.value)}
      onPick={repo => { add([{ kind: 'repo', name: repo, sub: 'Repositorio de GitHub', value: repo }]); setRepoOpen(false); backToPlus() }}
      onClose={() => setRepoOpen(false)} />}
    {layer === 'folder' && <Layer onClose={closeLayer}><FolderConfirm onCancel={closeLayer} onConfirm={pickLocal} /></Layer>}
    {layer === 'artifacts' && <Layer onClose={closeLayer}><ArtifactPicker added={items.filter(x => x.kind === 'artifact').map(x => x.value)} onCancel={closeLayer}
      onAdd={list => { add(list.map(a => ({ kind: 'artifact', name: a.title, sub: a.link ? 'Enlace' : 'Artefacto', value: a.key }))); closeLayer() }} /></Layer>}
  </Overlay>
}

// Segundo nivel sobre el modal: oscurece el modal de fondo sin cerrarlo.
function Layer({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return <div className="overlay np-layer" onMouseDown={e => e.target === e.currentTarget && onClose()}>{children}</div>
}

function FolderConfirm({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  return <div className="modal mdl np-confirm" role="alertdialog" aria-modal="true" aria-labelledby="np-confirm-t" aria-describedby="np-confirm-d">
    <h2 id="np-confirm-t">¿Elegir una carpeta que Claude pueda usar sin preguntar?</h2>
    <p id="np-confirm-d">En cualquier hilo de este proyecto, Claude podrá ejecutar comandos y modificar archivos en la carpeta que elijas, sin pedirte permiso cada vez. Puedes quitarla cuando quieras desde Configuración del proyecto, en Entorno.</p>
    <div className="acts3"><button className="btn" autoFocus onClick={onCancel}>Cancelar</button><button className="btn dark" onClick={onConfirm}>Elegir carpeta</button></div>
  </div>
}

// Repositorios ya usados en los entornos de los proyectos de CAS. CAS todavía no está conectado a GitHub, así que la
// lista no se completa desde allí: se puede escribir propietario/repositorio para agregarlo.
function RepoPicker({ anchor, added, onPick, onClose }: { anchor: HTMLElement; added: string[]; onPick: (repo: string) => void; onClose: () => void }) {
  const known = useS(s => s.projects).flatMap(p => p.env.repos)
  const [q, setQ] = useState(''); const [sel, setSel] = useState(0); const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; max: number } | null>(null)
  // Se abre debajo del botón +, sobre el modal; si no hay lugar, la lista se acorta antes de pasar arriba del botón.
  useLayoutEffect(() => {
    const place = () => { const r = anchor.getBoundingClientRect(); const below = innerHeight - r.bottom - 6 - 8
      const up = below < 180 && r.top > below
      const room = Math.max(120, (up ? r.top - 6 - 8 : below) - 52)
      const max = Math.min(248, room); const h = 52 + max
      setPos({ left: Math.max(8, Math.min(r.right - REPO_W, innerWidth - REPO_W - 8)), top: up ? Math.max(8, r.top - 6 - h) : r.bottom + 6, max }) }
    place(); addEventListener('resize', place); return () => removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => {
    const down = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !anchor.contains(t)) onClose() }
    addEventListener('mousedown', down); return () => removeEventListener('mousedown', down)
  }, [anchor, onClose])
  const l = q.trim().toLowerCase()
  const list = [...new Set(known)].filter(r => !added.includes(r) && r.toLowerCase().includes(l))
  const typed = REPO.test(q.trim()) && !list.some(r => r.toLowerCase() === l) && !added.some(r => r.toLowerCase() === l) ? q.trim() : null
  const rows = typed ? [...list, typed] : list
  const key = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(0, sel - 1)) }
    else if (e.key === 'Enter' && rows[sel]) { e.preventDefault(); onPick(rows[sel]) }
  }
  return <div ref={ref} className="np-rp" role="dialog" aria-label="Agregar repositorio" style={{ width: REPO_W, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}>
    <div className="np-rps"><Icon n="search" s={15} /><input autoFocus placeholder="Buscar repositorios…" aria-label="Buscar repositorios" value={q} onChange={e => { setQ(e.target.value); setSel(0) }} onKeyDown={key} role="combobox" aria-expanded aria-controls="np-rp-list" aria-activedescendant={rows[sel] ? 'np-rp-' + sel : undefined} />
      <button className="ib" disabled aria-label="Actualizar repositorios" data-tip="Disponible cuando CAS se conecte a GitHub"><Icon n="refresh" s={14} /></button>
      <button className="ib" disabled aria-label="Configurar GitHub" data-tip="Disponible cuando CAS se conecte a GitHub"><Icon n="gear2" s={14} /></button></div>
    <div className="np-rpl" id="np-rp-list" role="listbox" aria-label="Repositorios" style={{ maxHeight: pos?.max }}>
      {rows.map((r, i) => <button key={r} id={'np-rp-' + i} role="option" aria-selected={i === sel} className={'np-rpo' + (i === sel ? ' on' : '')} onMouseEnter={() => setSel(i)} onClick={() => onPick(r)}>{r === typed && !list.includes(r) ? <>Agregar <b>{r}</b></> : r}</button>)}
      {!rows.length && <div className="np-empty">{known.length && !l ? 'Ya agregaste todos los repositorios conocidos.' : 'CAS todavía no está conectado a GitHub. Escribe propietario/repositorio para agregarlo.'}</div>}
    </div>
  </div>
}

interface ArtifactRow { key: string; title: string; where: string; link?: boolean }
function ArtifactPicker({ added, onAdd, onCancel }: { added: string[]; onAdd: (list: ArtifactRow[]) => void; onCancel: () => void }) {
  const projects = useS(s => s.projects)
  const [q, setQ] = useState(''); const [picked, setPicked] = useState<ArtifactRow[]>([])
  const all: ArtifactRow[] = []
  for (const p of projects) if (!p.archived) for (const a of p.artifacts) { const key = 'art:' + p.id + ':' + a.id; if (!added.includes(key)) all.push({ key, title: a.title, where: p.name }) }
  const l = q.trim().toLowerCase()
  const link = LINK.test(q.trim()) && !added.includes(q.trim()) ? { key: q.trim(), title: q.trim(), where: 'Enlace', link: true } : null
  const rows = [...(link ? [link] : []), ...picked.filter(x => x.link && x.key !== link?.key), ...all.filter(a => link || a.title.toLowerCase().includes(l) || a.where.toLowerCase().includes(l))]
  const on = (r: ArtifactRow) => picked.some(x => x.key === r.key)
  const toggle = (r: ArtifactRow) => setPicked(on(r) ? picked.filter(x => x.key !== r.key) : [...picked, r])
  return <div className="modal mdl np-art" role="dialog" aria-modal="true" aria-label="Agregar un artefacto">
    <div className="hr"><h2>Agregar un artefacto</h2><button className="ib" onClick={onCancel} aria-label="Cerrar"><Icon n="x" s={16} /></button></div>
    <label className="np-as"><Icon n="search" s={16} /><input autoFocus placeholder="Buscar artefactos o pegar un enlace" aria-label="Buscar artefactos o pegar un enlace" value={q} onChange={e => setQ(e.target.value)} /></label>
    <div className="np-al" role="group" aria-label="Artefactos">
      {rows.map(r => <label key={r.key} className="np-ar"><input type="checkbox" className="np-cb" checked={on(r)} onChange={() => toggle(r)} /><span className={'cbx' + (on(r) ? ' on' : '')} aria-hidden>{on(r) && <Icon n="check" s={13} />}</span>
        <Icon n={r.link ? 'globe' : 'copy'} s={17} /><span className="t">{r.title}</span><span className="w">{r.where}</span></label>)}
      {!rows.length && <div className="np-empty">{all.length ? 'Sin resultados' : 'Todavía no hay artefactos en CAS. Puedes pegar un enlace a uno.'}</div>}
    </div>
    <div className="acts3"><button className="btn" onClick={onCancel}>Cancelar</button><button className="btn dark" disabled={!picked.length} onClick={() => onAdd(picked)}>Agregar</button></div>
  </div>
}
