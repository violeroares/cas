import { archiveConv, unarchiveConv } from '../session-close'
import { useEffect, useRef, useState } from 'react'
import { Icon, DuetFace } from '../icons'
import { actToggle } from './Activity'
import { profileName } from '../profile-contract'
import { ProfileAvatar } from './ProfileAvatar'
import { getState, setPref, panelVisible, back, createConv, deleteConv, forward, go, isDocked, isNarrow, openMenu, openModal, set, setMode, toast, peekEnd, peekHold, peekStart, toggleSidebar, togglePanel, updateConv, updateProject, useS } from '../store'
import type { Conv, MenuItem } from '../types'
import { workspaceOperation } from '../environment'
import type { WorkspaceSelection } from '../environment-contract'
import { IB } from './ui'
import { PERMS } from '../data'
import { codePermissionMode } from '../chat-contract'
import { PIcon } from '../views/Project'

export function Titlebar() {
  const s = useS(x => ({ mode: x.mode, docked: isDocked(x), narrow: isNarrow(x), sw: x.sidebarW, h: x.history.length, f: x.fwd.length, panel: panelVisible(x), full: isNarrow(x) && x.panelFull, pw: x.panel.w, view: x.view, drawer: x.drawerOpen, peek: x.sidebarPeek, w: x.w }))
  const conv = useS(x => x.view.n === 'conv' ? x.convs.find(c => c.id === (x.view as any).id) : undefined)
  const proj = useS(x => x.view.n === 'project' ? x.projects.find(p => p.id === (x.view as any).id) : undefined)
  const sbVisible = s.docked || s.drawer
  const act = useS(x => !!x.prefs.actOpen)
  const isProj = !!proj
  // Code: the title ends where the right-hand controls begin, so long titles truncate instead of overlapping them.
  const rightRef = useRef<HTMLDivElement>(null)
  const [rightEdge, setRightEdge] = useState<number>()
  useEffect(() => {
    const node = rightRef.current
    if (!node || s.mode !== 'code') { setRightEdge(undefined); return }
    const measure = () => setRightEdge(Math.max(0, innerWidth - node.getBoundingClientRect().left + 12))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node); observer.observe(document.body)
    return () => observer.disconnect()
  })
  const isPage = ['library', 'projects', 'plugins', 'explore', 'scheduled'].includes(s.view.n)
  // Con el panel lateral abierto el panel ocupa toda la altura (como Claude): la cabecera termina donde empieza el panel y solo el botón del panel queda sobre él.
  const split = s.panel && !isProj && !isPage && !s.narrow
  const title = proj ? '' : s.view.n === 'home' ? (s.mode === 'code' ? 'Nueva sesión' : '') : s.view.n === 'conv' ? conv?.title ?? '' : ''
  const ctxLeft = s.docked ? s.sw + 20 : 157
  const appMenu = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, [
    { label: 'Nueva sesión', kbd: 'Ctrl+N', onClick: () => go({ n: 'home' }) }, { label: 'Buscar', kbd: 'Ctrl+K', onClick: () => openModal({ k: 'search', tab: 'Todo' }) }, { label: 'Configuración', kbd: 'Ctrl+,', onClick: () => openModal({ k: 'settings', s: 'Perfil' }) }, { sep: true },
    { label: 'Ver', items: [{ label: 'Alternar barra lateral', kbd: 'Ctrl+B', onClick: toggleSidebar }, { label: 'Alternar panel lateral', kbd: 'Ctrl+.', onClick: () => togglePanel() }, { label: 'Tema claro', onClick: () => set({ theme: 'light' }) }, { label: 'Tema oscuro', onClick: () => set({ theme: 'dark' }) }, { label: 'Tema del sistema', onClick: () => set({ theme: 'system' }) }] },
    { label: 'Ayuda', items: [{ label: 'Atajos de teclado', kbd: 'Ctrl+/', onClick: () => openModal({ k: 'shortcuts' }) }, { label: 'Novedades', onClick: () => openModal({ k: 'whatsnew' }) }] }, { sep: true }, { label: 'Salir', onClick: () => window.close() }], 240)
  return <>
    <div className="tb" style={split ? { right: s.pw } : undefined}>
      {(s.panel || s.view.n === 'conv') && !isProj && !isPage && <div className="tbline" style={{ left: s.docked ? s.sw : 0 }} />}
      <div className="tb-left">
        <IB icon="menu" tip="Menú" onClick={appMenu} s={15} />
        <IB icon="panelL" tip={s.docked || s.drawer ? 'Ocultar barra lateral' : 'Mostrar barra lateral'} kbd="Ctrl+B" onClick={toggleSidebar} s={16} tipl onMouseEnter={s.docked || s.drawer ? undefined : peekStart} onMouseLeave={peekEnd} />
        <IB icon="back" tip="Atrás" kbd="Alt+←" disabled={!s.h} onClick={back} s={14} /><IB icon="fwd" tip="Adelante" kbd="Alt+→" disabled={!s.f} onClick={forward} s={14} />
      </div>
      <div className="drag" style={{  marginRight: 0, marginLeft: sbVisible ? Math.max(0, (s.narrow ? Math.min(390, innerWidth * 0.85) : s.sw) - 140) : 0 }} />
      {!isProj && !isPage && <div className="tb-right" ref={rightRef} style={split ? { marginRight: 8 } : undefined}>
        {s.mode === 'code' && !s.narrow && !s.panel && <button className="link" onClick={() => openModal({ k: 'whatsnew' })}>Novedades</button>}
        {s.view.n === 'conv' && s.mode === 'code' && <IB icon="share" tip="Compartir" onClick={() => openModal({ k: 'share', id: (s.view as any).id })} />}
        {s.view.n === 'conv' && (s.mode === 'code' ? <IB icon="list" tip="Panel de actividad" on={act} onClick={actToggle} /> : <IB icon="list" tip="Esquema de la conversación" onClick={() => toast('Esquema de la conversación')} />)}{s.view.n === 'home' && s.mode === 'chat' && <IB icon="user" tip="Chat temporal" onClick={() => toast('Chat temporal activado')} />}
        {!split && <IB icon="panelR" tip={s.panel ? 'Ocultar panel lateral' : 'Mostrar panel lateral'} kbd="Ctrl+." on={s.panel} onClick={() => togglePanel()} tipr />}
      </div>}
    </div>
    {split && <div className="tb-right tb-pbtn"><IB icon="panelR" tip="Ocultar panel lateral" kbd="Ctrl+." on onClick={() => togglePanel()} tipr /></div>}
    {!sbVisible || !s.drawer ? null : null}
    {title && !s.drawer && <div className={'ctx' + (conv ? ' chat-context' : '') + (s.peek ? ' under' : '')} style={{ left: ctxLeft, ...(s.mode === 'code' && rightEdge !== undefined ? { right: rightEdge, maxWidth: 'none' } : s.narrow ? { right: 260, maxWidth: 'none' } : {}) }}>
      {s.docked && <span style={{ position: 'absolute', left: -20, top: 12, bottom: 12 }} />}
      {proj && <PIcon p={proj} s={26} />}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, color: proj ? 'var(--fg)' : undefined }}>{title}</span>
      {proj && <button className="ib" aria-label="Opciones del proyecto" style={{ color: "var(--fg)" }} onClick={e => openMenu(e.currentTarget, [{ icon: "pin", label: proj.pinned ? "Desfijar" : "Fijar", onClick: () => updateProject(proj.id, { pinned: !proj.pinned }) }, { icon: "gear2", label: "Configuración del proyecto", onClick: () => openModal({ k: "projectEdit", id: proj.id, s: "General" }) }, { sep: true }, { icon: "trash", label: "Eliminar", danger: true, onClick: () => openModal({ k: "delete", id: proj.id, what: "project" }) }], 240)}><Icon n="more" s={15} /></button>}
      {conv && <button className="ib" aria-label="Opciones" style={{ color: 'var(--fg)' }} onClick={e => convMenu(e, conv, true)}><Icon n="more" s={15} /></button>}
    </div>}
  </>
}
/** Code sessions use Claude Desktop's session menu; entries without a CAS feature yet stay visible but disabled. */
const codeConvMenu = (anchor: HTMLElement | { x: number; y: number }, c: Conv, header: boolean) => {
  const perm = codePermissionMode(c.perm)
  const permName = (id: string) => id === 'Plan' ? 'Planificación' : id
  openMenu(anchor, [
    { label: 'Abrir PR', kbd: 'G', disabled: true }, { label: 'Abrir en', items: [], disabled: true }, { sep: true },
    { label: c.pinned ? 'Desfijar' : 'Fijar', kbd: 'P', onClick: () => updateConv(c.id, { pinned: !c.pinned }) },
    { label: 'Marcar como no leído', kbd: 'U', disabled: true },
    { label: 'Cambiar nombre', kbd: 'R', onClick: () => openModal({ k: 'rename', id: c.id, value: c.title }) }, { sep: true },
    { label: 'Mover', items: [], disabled: true }, { sep: true },
    { label: 'Bifurcar', kbd: 'F', disabled: true }, { label: 'Continuar en la nube', disabled: true },
    ...(header ? [
      { label: 'Compartir', onClick: () => openModal({ k: 'share', id: c.id }) },
      { label: 'Modo de permisos', trail: permName(perm), submenuWidth: 385, items: ['Automático', 'Manual', 'Aceptar ediciones', 'Plan'].map(id => ({ label: permName(id),
        sub: id === 'Plan' ? 'Explora y presenta un plan antes de editar' : PERMS.find(p => p.id === id)?.d, checked: id === perm, onClick: () => { updateConv(c.id, { perm: id }); setPref('codePermission', id) } })) } as MenuItem,
    ] : []),
    // A session that started without a folder works in a directory CAS made for it; this keeps it as an environment.
    ...(c.runtime === 'pi' && !c.workspaceId && !c.folderId && !c.folderIds?.length ? [{ label: 'Guardar como entorno', onClick: () => openModal({ k: 'saveSessionEnv', id: c.id }) }] : []),
    { label: 'Más', items: [], disabled: true }, { sep: true },
    { label: c.archived ? 'Desarchivar' : 'Archivar', kbd: 'A', onClick: () => c.archived ? unarchiveConv(c.id) : void archiveConv(c.id) },
    { label: 'Eliminar', kbd: 'Retroceso', danger: true, onClick: () => openModal({ k: 'delete', id: c.id, what: 'conv' }) }], 310)
}
export const convMenu = (e: React.MouseEvent | { currentTarget: HTMLElement }, c: Conv, header = false) => c.kind === 'code' ? codeConvMenu((e as any).currentTarget, c, header) : openMenu((e as any).currentTarget, [
  { icon: 'pin', label: c.pinned ? 'Desfijar' : 'Fijar', onClick: () => updateConv(c.id, { pinned: !c.pinned }) }, { icon: 'edit', label: 'Cambiar nombre', onClick: () => openModal({ k: 'rename', id: c.id, value: c.title }) },
  { icon: 'projects', label: 'Agregar al proyecto', items: useProjectsFor(c) }, { icon: 'share', label: 'Compartir', onClick: () => openModal({ k: 'share', id: c.id }) }, { sep: true },
  { icon: 'file', label: 'Archivar', onClick: () => { updateConv(c.id, { archived: true }); toast('Archivado') } }, { icon: 'trash', label: 'Eliminar', danger: true, onClick: () => openModal({ k: 'delete', id: c.id, what: 'conv' }) }], 220)
function useProjectsFor(c: Conv) { return (window as any).__projects?.map((p: any) => ({ label: p.name, checked: c.projectId === p.id, onClick: () => updateConv(c.id, { projectId: c.projectId === p.id ? undefined : p.id }) })) ?? [] }

function Item({ c, on, sm, indent }: { c: Conv; on: boolean; sm?: boolean; indent?: boolean }) {
  return <div className={'item' + (on ? ' on' : '') + (sm ? ' small' : '') + (indent ? ' indent' : '')} tabIndex={0} onClick={() => go({ n: 'conv', id: c.id })} onKeyDown={e => e.key === 'Enter' && go({ n: 'conv', id: c.id })}
    onContextMenu={e => { e.preventDefault(); if (c.kind === 'code') { codeConvMenu({ x: e.clientX, y: e.clientY }, c, false); return }; openMenu({ x: e.clientX, y: e.clientY }, [{ label: c.pinned ? 'Desfijar' : 'Fijar', onClick: () => updateConv(c.id, { pinned: !c.pinned }) }, { label: 'Cambiar nombre', onClick: () => openModal({ k: 'rename', id: c.id, value: c.title }) }, { label: 'Archivar', onClick: () => updateConv(c.id, { archived: true }) }, { label: 'Eliminar', danger: true, onClick: () => openModal({ k: 'delete', id: c.id, what: 'conv' }) }], 200) }}>
    <span className="t">{c.title}</span>{c.warn && <Icon n="warn" s={15} style={{ color: 'var(--muted)' }} />}
    <button className="dots" aria-label="Opciones" onClick={e => { e.stopPropagation(); convMenu(e, c) }}><Icon n="more" s={15} /></button>
  </div>
}

/** Full name of a session or group in the sidebar, shown beside the sidebar only when the visible text is cut off. */
function useOverflowTip() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null)
  return {
    tip,
    onMouseOver: (e: React.MouseEvent) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.sgroup .item, .sgroup .glabel')
      const label = row?.querySelector<HTMLElement>('.t, .gname')
      if (!row || !label || label.scrollWidth <= label.clientWidth + 1) { setTip(null); return }
      const side = row.closest('.sidebar')?.getBoundingClientRect(), box = row.getBoundingClientRect()
      setTip({ text: label.textContent ?? '', x: (side?.right ?? box.right) + 8, y: box.top + box.height / 2 })
    },
    onMouseLeave: () => setTip(null),
  }
}

export function Sidebar() {
  const s = useS(x => x); const docked = isDocked(s); const narrow = isNarrow(s); const floating = !docked
  ;(window as any).__projects = s.projects
  const overflowTip = useOverflowTip()
  const visible = docked || (narrow && s.drawerOpen) || s.sidebarPeek
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => { if (!visible) setScrolled(false) }, [visible])
  if (!visible) return null
  const code = s.mode === 'code'; const v = s.view
  const name = profileName(s.prefs) || 'Usuario'
  const R = ({ icon, label, to, badge, node }: { icon?: string; label: string; to: any; badge?: string; node?: React.ReactNode }) => {
    const on = v.n === to.n || (to.n === 'projects' && v.n === 'project') || (to.n === 'home' && v.n === 'home' && !!node === false && label === 'Crear')
    return <button className={'row' + (on ? ' on' : '')} onClick={() => to.fn ? to.fn() : go(to)}>{node ?? <Icon n={icon!} s={16} />}<span className="lbl">{label}</span>{badge && <span className="badge">{badge}</span>}</button>
  }
  const pinned = s.convs.filter(c => c.kind === (code ? 'code' : 'chat') && c.pinned && !c.archived)
  const pinnedProj = s.projects.filter(p => p.pinned) // Projects belong to both modes; pinned sessions stay in their own.
  const list = s.convs.filter(c => c.kind === (code ? 'code' : 'chat') && !c.pinned && !c.archived).sort((a, b) => b.updated - a.updated)
  const groups = code ? ENV_GROUPS(list) : []
  const sec = (k: string, label: string, right?: React.ReactNode) => <button className="sec" onClick={() => set(x => ({ collapsed: { ...x.collapsed, [k]: !x.collapsed[k] } }))}>{label}<Icon n={s.collapsed[k] ? 'chevR' : 'chevD'} s={13} /><span className="sp" />{right}</button>
  const startInGroup = async (c: Conv) => {
    const selection: WorkspaceSelection = c.workspaceId ? { workspaceId: c.workspaceId } : c.folderIds?.length ? { folderIds: c.folderIds } : c.folderId ? { folderId: c.folderId } : {}
    if (!await workspaceOperation({ action: 'select-workspace', selection })) return
    go({ n: 'home' }, 'code')
    setTimeout(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label=Mensaje]')?.focus(), 50)
  }
  const groupMenu = (el: HTMLButtonElement) => {
    const header = el.closest('.sec'); header?.classList.add('open'); el.classList.add('open')
    const current = (label: string) => [{ label, checked: true }]
    openMenu(el, [
      { label: 'Agrupar por', trail: 'Carpeta', items: [...current('Carpeta'), { label: 'Proyecto', disabled: true }, { label: 'Estado', disabled: true }, { label: 'Ninguno', disabled: true }] },
      { label: 'Ordenar por', trail: 'Última actualización', items: [...current('Última actualización'), { label: 'Fecha de creación', disabled: true }] },
      { label: 'Última actividad', trail: 'Siempre', items: [...current('Siempre'), { label: 'Últimas 24 horas', disabled: true }, { label: 'Últimos 7 días', disabled: true }] },
      { label: 'Mostrar', disabled: true }, { sep: true },
      { label: 'Nueva sección', disabled: true }, { sep: true },
      { label: 'Restablecer valores predeterminados', disabled: true },
      { label: 'Ver todo', onClick: () => openModal({ k: 'search', tab: 'Sesiones' }) },
      { label: 'Ver archivadas', disabled: true },
    ], 300)
    const i = setInterval(() => { if (getState().menu?.anchor !== el) { header?.classList.remove('open'); el.classList.remove('open'); clearInterval(i) } }, 150)
  }
  return <>
    {overflowTip.tip && <div className="ovf-tip" role="tooltip" style={{ left: overflowTip.tip.x, top: overflowTip.tip.y }}>{overflowTip.tip.text}</div>}
    {narrow && s.drawerOpen && <div className="scrim" onMouseDown={() => set({ drawerOpen: false })} />}
    <aside className={'sidebar' + (floating ? ' drawer' : '') + (scrolled && !s.sidebarPeek ? ' sb-scrolled' : '')} style={{ width: narrow ? Math.min(390, innerWidth * 0.85) : s.sidebarW }} aria-label="Barra lateral" onMouseEnter={peekHold} onMouseLeave={peekEnd}>
      <div className="sb-top"><div className="mode" role="tablist">
        <button className={s.mode === 'chat' ? 'on' : ''} role="tab" aria-selected={s.mode === 'chat'} data-tip="Chat" onClick={() => setMode('chat')}><Icon n="chat" s={16} /></button>
        <button className={s.mode === 'code' ? 'on' : ''} role="tab" aria-selected={s.mode === 'code'} data-tip="Code" onClick={() => setMode('code')}><Icon n="code" s={16} /></button></div></div>
      <div className="sb-body" onMouseOver={overflowTip.onMouseOver} onMouseLeave={overflowTip.onMouseLeave} onScroll={e => { overflowTip.onMouseLeave(); setScrolled(e.currentTarget.scrollTop > 0) }}>
      <nav className="sb-nav">
        <button className={'row' + (v.n === 'home' ? ' on' : '')} onClick={() => go({ n: 'home' })} title="Ctrl+N"><Icon n="plus" s={16} /><span className="lbl">Crear</span></button>
        <button className="row" onClick={() => openModal({ k: 'search', tab: 'Todo' })}><Icon n="search" s={16} /><span className="lbl">Buscar</span></button>
        <R icon="projects" label="Proyectos" to={{ n: 'projects' }} badge={code ? 'Beta' : undefined} /><R icon="library" label="Tu biblioteca" to={{ n: 'library' }} />
        {!code && <R label="Claude Duet" to={{ n: 'duet' }} node={<DuetFace s={19} />} />}{!code && <R icon="explore" label="Explorar" to={{ n: 'explore' }} badge="Beta" />}
        <R icon="plugin" label="Plugins" to={{ n: 'plugins' }} />
        {code && <button className={'row' + (v.n === 'scheduled' ? ' on' : '')} onClick={e => openMenu(e.currentTarget, [{ icon: 'clock', label: 'Programadas', onClick: () => go({ n: 'scheduled' }) }, { icon: 'file', label: 'Archivadas', onClick: () => toast('Sin sesiones archivadas') }, { icon: 'sliders', label: 'Personalizar', onClick: () => openModal({ k: 'settings', s: 'Code' }) }], 220)}><Icon n="more" s={16} /><span className="lbl">Más</span></button>}
      </nav>
      <div className="sb-scroll">
        {sec('pinned', 'Fijados')}
        {!s.collapsed.pinned && <>{pinnedProj.map(p => <button key={p.id} className="item" onClick={() => go({ n: 'project', id: p.id })}><Icon n="projects" s={17} style={{ color: 'var(--green)' }} /><span className="t">{p.name}</span></button>)}{pinned.map(c => <Item key={c.id} c={c} on={v.n === 'conv' && v.id === c.id} sm={code} />)}</>}
        <div style={{ height: 20 }} />
        {code ? groups.map(([env, cs]) => <div key={env} className={'sgroup' + (s.collapsed['g' + env] ? '' : ' open')}>
          <div className="sec grp">
            <button className="glabel" aria-expanded={!s.collapsed['g' + env]} title={env} onClick={() => set(x => ({ collapsed: { ...x.collapsed, ['g' + env]: !x.collapsed['g' + env] } }))}><span className="gname">{env}</span><Icon n={s.collapsed['g' + env] ? 'chevR' : 'chevD'} s={13} /></button>
            <button className="ib more" aria-label={'Opciones de ' + env} data-tip="Opciones" data-tipr="" onClick={e => groupMenu(e.currentTarget)}><Icon n="filter" s={17} /></button>
            <button className="ib more" aria-label={'Nueva sesión en ' + env} data-tip="Nueva sesión" data-tipr="" onClick={() => void startInGroup(cs[0])}><Icon n="plus" s={17} /></button>
          </div>
          {!s.collapsed['g' + env] && cs.map(c => <Item key={c.id} c={c} sm indent on={v.n === 'conv' && v.id === c.id} />)}</div>)
          : <>{sec('recents', 'Recientes', <span className="ib" style={{ width: 24, height: 24 }} role="button" aria-label="Filtrar" onClick={e => { e.stopPropagation(); openMenu(e.currentTarget as HTMLElement, [{ label: 'Todos los chats', checked: true }, { label: 'Solo proyectos' }, { label: 'Favoritos' }], 200) }}><Icon n="filter" s={17} /></span>)}
            {!s.collapsed.recents && <>{list.slice(0, 5).map(c => <Item key={c.id} c={c} on={v.n === 'conv' && v.id === c.id} />)}<button className="viewall" onClick={() => openModal({ k: 'search', tab: 'Sesiones' })}>Ver todo</button></>}</>}
      </div></div>
      <div className="sb-foot">
        <button className="user" aria-label="Menú de usuario" onClick={e => openMenu(e.currentTarget, [
          { header: name }, { icon: 'gear2', label: 'Configuración', kbd: 'Ctrl+,', onClick: () => openModal({ k: 'settings', s: 'Perfil' }) }, { icon: 'gauge', label: 'Uso', onClick: () => openModal({ k: 'settings', s: 'Uso' }) },
          { icon: 'globe', label: 'Idioma', onClick: () => toast('Idioma: Español') }, { icon: 'help', label: 'Ayuda', items: [{ label: 'Atajos de teclado', kbd: 'Ctrl+/', onClick: () => openModal({ k: 'shortcuts' }) }, { label: 'Novedades', onClick: () => openModal({ k: 'whatsnew' }) }, { label: 'Enviar comentarios', onClick: () => openModal({ k: 'feedback' }) }] }, { icon: 'chat', label: 'Enviar comentarios', onClick: () => toast('Comentarios (simulado)') },
          { sep: true },
          { icon: 'devices', label: 'Obtén apps y extensiones', onClick: () => toast('Abriría claude.com/download') }, { icon: 'key', label: 'Obtener claves de API', ext: true, onClick: () => toast('Abriría console.anthropic.com') }], 272, true)}>
          <ProfileAvatar /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span><Icon n="chevD" s={12} /></button>
        <div className="sp" />
        {code ? <span className="redring" title="Estado" /> : <IB icon="deviceUp" tip="Conectar dispositivo" onClick={() => toast('Dispositivos conectados: 1')} />}
      </div>
      {docked && <div className="resizer" onMouseDown={e => { const mv = (ev: MouseEvent) => set({ sidebarW: Math.max(240, Math.min(480, ev.clientX)) }); const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up) }; addEventListener('mousemove', mv); addEventListener('mouseup', up) }} onDoubleClick={() => set({ sidebarW: 320 })} />}
    </aside></>
}
function ENV_GROUPS(list: Conv[]): [string, Conv[]][] { const m = new Map<string, Conv[]>(); list.forEach(c => { const k = c.env ?? 'Sin proyecto'; m.set(k, [...(m.get(k) ?? []), c]) }); return [...m.entries()] }
