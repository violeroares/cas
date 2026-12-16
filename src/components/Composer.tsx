import { ModelSelector } from './ModelSelector'
import { ContextMeter } from './Context'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import { BRANCHES, ENVIRONMENTS, FOLDERS, PERMS, PLUGINS, SLASH } from '../data'
import { getState, openMenu, openModal, set, stop, toast, updateConv, useS } from '../store'
import type { Conv, Kind, MenuItem } from '../types'

const thumb = (f: File) => new Promise<string>((ok, no) => {
  const src = URL.createObjectURL(f); const img = new Image()
  img.onload = () => { const k = Math.min(1, 1200 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(src); ok(c.toDataURL('image/jpeg', .85)) }
  img.onerror = () => { URL.revokeObjectURL(src); no() }; img.src = src
})
const Wave = () => <Icon n="wave" s={16} />

interface Props { kind: Kind; conv?: Conv; draftKey: string; home?: boolean; placeholder?: string; busy?: boolean; onSubmit: (t: string, images?: string[]) => void | boolean
  local?: any; setLocal?: (p: any) => void }
export function Composer({ kind, conv, draftKey, home, placeholder, busy, onSubmit, local, setLocal }: Props) {
  const piChat = kind === 'chat' && (home || conv?.runtime === 'pi' || (conv?.runtime !== 'prototype' && !conv?.projectId))
  const pending = (items: MenuItem[]) => piChat
    ? items.map(item => item.sep || item.header || item.search ? item : { ...item, disabled: true })
    : items
  const draft = useS(s => s.drafts[draftKey] ?? ''); const defs = useS(s => s.defaults); const plugins = useS(s => s.plugins)
  const ta = useRef<HTMLTextAreaElement>(null); const [files, setFiles] = useState<{ name: string; url?: string }[]>([])
  useEffect(() => setFiles([]), [draftKey])
  const addFiles = (list: File[]) => { if (!piChat) list.forEach(async f => {
    const url = f.type.startsWith('image/') ? await thumb(f) : undefined
    setFiles(x => [...x, { name: f.name || 'imagen.png', url }])
  }) }
  const src: any = conv ?? local ?? defs
  const put = (p: any) => conv ? updateConv(conv.id, p) : setLocal ? setLocal(p) : set({ defaults: { ...defs, ...p } })
  useEffect(() => { const t = ta.current; if (t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 240) + 'px' } }, [draft])
  const setDraft = (v: string) => set(s => ({ drafts: { ...s.drafts, [draftKey]: v } }))
  const images = files.flatMap(f => f.url ? [f.url] : [])
  const submit = () => { if ((draft.trim() || images.length) && !busy) { if (onSubmit(draft, images) === false) return; setDraft(''); setFiles([]) } }
  const model = src.model ?? defs.model; const effort = src.effort ?? defs.effort; const perm = src.perm ?? defs.perm
  const has = draft.trim().length > 0 || images.length > 0
  const col = !home && files.length > 0
  const slash = draft.startsWith('/') && !draft.includes(' ') && kind === 'code'
  const permItem: MenuItem = { icon: 'lock', label: 'Modo de permisos', trail: perm, items: PERMS.map(p => ({ label: p.id, sub: p.d, checked: p.id === perm, onClick: () => put({ perm: p.id }) })) }
  const attach = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, pending(kind === 'code' ? [
    { icon: 'paperclip', label: 'Agregar archivos o fotos', kbd: 'Ctrl+U', onClick: () => { setFiles([...files, { name: 'captura.png' }]); toast('Archivo agregado') } },
    { icon: 'folder', label: 'Agregar carpeta', onClick: async () => { const p = await (window as any).desktop?.pickFolder(); if (p) toast('Carpeta agregada') } },
    { icon: 'github', label: 'Importar incidencia de GitHub', onClick: () => toast('Conecta GitHub primero') },
    { icon: 'slash', label: 'Comandos de barra', onClick: () => setDraft('/') },
    { icon: 'plugin', label: 'Plugins', items: plugins.map(p => ({ label: p.name, checked: p.on, keep: true, onClick: () => set(s => ({ plugins: s.plugins.map(x => x.id === p.id ? { ...x, on: !x.on } : x) })) })) }, permItem,
  ] : [
    { icon: 'paperclip', label: 'Agregar archivos o fotos', kbd: 'Ctrl+U', onClick: () => { setFiles([...files, { name: 'captura.png' }]); toast('Archivo agregado') } },
    { icon: 'folder', label: 'Agregar a un proyecto', onClick: () => toast('Elige un proyecto en el selector inferior') },
    { icon: 'globe', label: 'Búsqueda web', toggle: getState().prefs.webSearch, keep: true, onToggle: v => set(s => ({ prefs: { ...s.prefs, webSearch: v } })) },
    { icon: 'plugin', label: 'Plugins', items: plugins.map(p => ({ label: p.name, checked: p.on, onClick: () => set(s => ({ plugins: s.plugins.map(x => x.id === p.id ? { ...x, on: !x.on } : x) })) })) },
  ]), 280)
  const micMenu = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, pending([{ header: 'Micrófono' }, { label: 'Predeterminado del sistema', checked: true }, { label: 'Realtek Audio' }, { sep: true }, { label: 'Configuración de voz', onClick: () => openModal({ k: 'settings', s: 'desktop' }) }]), 240)
  const mic = <><button className="ib" data-tip="Dictar" aria-disabled={piChat || undefined} onClick={piChat ? undefined : () => toast('Dictado simulado')}><Icon n="mic" s={16} /></button></>
  const chev = <button className="ib" style={{ width: 16 }} aria-label="Opciones de dictado" onClick={micMenu}><Icon n="chevD" s={10} /></button>
  const trig = (e: React.MouseEvent<HTMLButtonElement>, items: MenuItem[], w: number) => { const el = e.currentTarget; el.classList.add('open'); openMenu(el, items, w); const off = () => { el.classList.remove('open'); removeEventListener('mouseup', off) }; setTimeout(() => { const i = setInterval(() => { if (!getState().menu) { el.classList.remove('open'); clearInterval(i) } }, 150) }, 0) }
  const proj = (src.projectId && getState().projects.find(p => p.id === src.projectId)?.name) || null
  const envLabel = src.env ?? defs.env
  const envs: string[] = [...((getState().prefs.envs ?? []) as { name: string }[]).map(e => e.name), ...ENVIRONMENTS]
  const envItem = (x: string): MenuItem => ({ icon: 'cube', label: x, find: true, checked: x === envLabel, onClick: () => put({ env: x }) })
  const envMenu = (e: React.MouseEvent<HTMLButtonElement>) => trig(e, [{ search: true, label: 'Buscar' }, { icon: 'edit', label: 'Empezar desde cero', onClick: () => put({ env: 'Sin proyecto' }) }, { icon: 'folderOpen', label: 'Abrir una carpeta', onClick: async () => { const p = await (window as any).desktop?.pickFolder(); if (p) put({ env: p.split(/[\\/]/).pop() }) } },
    ...envs.slice(0, 2).map(envItem), { sep: true }, { icon: 'folder', label: 'Carpetas', items: FOLDERS.map(f => ({ label: f, onClick: () => put({ env: f.split('\\').pop() }) })) }, { icon: 'github', label: 'Conectar GitHub', onClick: () => toast('GitHub conectado (simulado)') }, { icon: 'cube', label: 'Entornos', items: [...envs.slice(0, 3).map(envItem), ...(envs.length > 3 ? [{ icon: 'chevD', label: 'Mostrar ' + (envs.length - 3) + ' más', expand: envs.slice(3).map(envItem) }] : []),
      { icon: 'plus', label: 'Nuevo entorno', sub: 'Guarda carpetas y una rama para volver a usarlas', onClick: () => openModal({ k: 'newEnv', onCreate: (env, where) => put({ env, where }) }) },
      { sep: true }, { header: 'Otras máquinas' }, { icon: 'terminal', label: 'Ubuntu', onClick: () => put({ where: 'Ubuntu' }) }, { icon: 'desktop', label: 'CHRIS-PC', onClick: () => put({ where: 'CHRIS-PC' }) },
      { icon: 'plus', label: 'Agregar conexión SSH', onClick: () => openModal({ k: 'ssh' }) }, { icon: 'plus', label: 'Agregar una computadora', onClick: () => openModal({ k: 'newEnv' }) }] }], 300)
  const whereMenu = (e: React.MouseEvent<HTMLButtonElement>) => trig(e, [{ header: 'Se ejecuta en' }, { icon: 'laptop', label: 'Local', checked: (src.where ?? 'Local') === 'Local', onClick: () => put({ where: 'Local' }) }, { icon: 'cloud', label: 'Nube', checked: src.where === 'Nube', onClick: () => put({ where: 'Nube' }) },
    { icon: 'plus', label: 'Agregar conexión SSH', onClick: () => openModal({ k: 'ssh' }) }, { icon: 'terminal', label: 'Otras máquinas', items: [{ label: 'devbox (dev@devbox.internal)', onClick: () => put({ where: 'devbox' }) }, { label: 'WSL · Ubuntu', onClick: () => put({ where: 'WSL' }) }] },
    { sep: true }, { icon: 'branch', label: 'Rama', trail: src.branch ?? 'main', disabled: true }, { icon: 'branch', label: 'Worktree', toggle: !!src.worktree, keep: true, onToggle: v => put({ worktree: v }) }], 300)
  const projMenu = (e: React.MouseEvent<HTMLButtonElement>) => trig(e, pending([{ search: true, label: 'Buscar' },
    ...getState().projects.map(p => ({ icon: 'projects', label: p.name, find: true, checked: src.projectId === p.id, onClick: () => put({ projectId: p.id }) })),
    { sep: true }, { icon: 'plus', label: 'Nuevo proyecto', onClick: () => openModal({ k: 'newProject' }) },
    { icon: 'folderPlus', label: 'Agregar carpeta', onClick: async () => { const p = await (window as any).desktop?.pickFolder(); if (p) put({ folder: p }) } }]), 254)
  return <>
    <div className={'composer' + (col ? ' col' : '')} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); addFiles(Array.from(e.dataTransfer.files)) }}
      onPaste={e => { const imgs = Array.from(e.clipboardData.files).filter(f => f.type.startsWith('image/')); if (imgs.length) { e.preventDefault(); addFiles(imgs) } }}>
      {slash && <div className="menu" style={{ position: 'absolute', bottom: 'calc(100% + 6px)', left: 0, width: 300 }}>{SLASH.filter(s => s[0].startsWith(draft)).map(s => <button key={s[0]} className="mi" onClick={() => setDraft(s[0] + ' ')}><b>{s[0]}</b><span className="gray" style={{ color: 'var(--muted)' }}>{s[1]}</span></button>)}</div>}
      {files.length > 0 && <div className="atts">{files.map((f, i) => <span key={i} className={f.url ? 'att img' : 'att'}>{f.url ? <img src={f.url} alt={f.name} /> : <><Icon n="file" s={13} />{f.name}</>}<button aria-label={'Quitar ' + f.name} onClick={() => setFiles(files.filter((_, k) => k !== i))}><Icon n="x" s={12} /></button></span>)}</div>}
      {!home && !col && <span className="lplus"><button className="ib" data-tip="Adjuntar" data-kbd="Ctrl+U" onClick={attach}><Icon n="plus" s={16} /></button></span>}
      <textarea ref={ta} rows={1} value={draft} autoFocus placeholder={placeholder} aria-label="Mensaje" onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} />
      <div className="comp-act">
        {(home || col) && <button className="ib" data-tip="Adjuntar" data-kbd="Ctrl+U" onClick={attach}><Icon n="plus" s={16} /></button>}<div className="sp" />
        {has ? <><button className="ib" data-tip="Modo de voz" aria-disabled={piChat || undefined}><Wave /></button>{mic}{chev}</> : kind === 'code' ? <>{mic}<button className="ib" data-tip="Modo de voz" aria-disabled={piChat || undefined} onClick={piChat ? undefined : () => toast('Modo de voz simulado')}><Wave /></button>{chev}</> : <>{mic}{chev}<button className="ib" data-tip="Modo de voz" aria-disabled={piChat || undefined} onClick={piChat ? undefined : () => toast('Modo de voz simulado')}><Wave /></button></>}
        {busy ? <button className={'send' + (kind === 'code' ? '' : ' chat')} aria-label="Detener" onClick={() => conv && stop(conv.id)}><Icon n="stop" s={13} /></button>
          : has && <button className="send" aria-label="Enviar" onClick={submit}><Icon n="send" s={16} /></button>}
      </div>
    </div>
    {home && (kind === 'code' ? <div className="selrow">
      <button className="sel" onClick={envMenu}><Icon n="cube" s={16} />{envLabel}<Icon n="chevD" s={13} /></button>
      <button className="sel" onClick={whereMenu}><Icon n={src.where === 'Nube' ? 'cloud' : 'laptop'} s={16} />{src.where ?? 'Local'}<Icon n="chevD" s={13} /></button><div className="sp" />
      <ModelSelector className="sel model-select" model={model} effort={effort} onChange={put} /></div>
      : <div className="selrow">
        <button className="sel plain" onClick={projMenu}>{proj ?? (src.folder ? src.folder.split('\\').pop() : 'Proyecto o carpeta')}<Icon n="chevD" s={13} /></button><div className="sp" />
        <ModelSelector className="sel model-select" model={model} effort={effort} onChange={put} />
        <button className="sel plain" onClick={e => openMenu(e.currentTarget, pending(PERMS.map(p => ({ label: p.id, sub: p.d, checked: p.id === perm, onClick: () => put({ perm: p.id }) }))), 300)}>{perm}</button></div>)}
  </>
}
