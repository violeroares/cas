import { Icon, DuetFace } from '../icons'
import { actToggle } from './Activity'
import { USER } from '../data'
import { panelVisible, back, createConv, deleteConv, forward, go, isDocked, isNarrow, openMenu, openModal, set, setMode, toast, toggleSidebar, togglePanel, updateConv, updateProject, useS } from '../store'
import type { Conv } from '../types'
import { IB } from './ui'
import { PIcon } from '../views/Project'

export function Titlebar() {
  const s = useS(x => ({ mode: x.mode, docked: isDocked(x), narrow: isNarrow(x), sw: x.sidebarW, h: x.history.length, f: x.fwd.length, panel: panelVisible(x), full: isNarrow(x) && x.panelFull, pw: x.panel.w, view: x.view, drawer: x.drawerOpen, w: x.w }))
  const conv = useS(x => x.view.n === 'conv' ? x.convs.find(c => c.id === (x.view as any).id) : undefined)
  const proj = useS(x => x.view.n === 'project' ? x.projects.find(p => p.id === (x.view as any).id) : undefined)
  const sbVisible = s.docked || s.drawer
  const act = useS(x => !!x.prefs.actOpen)
  const isProj = !!proj
  const isPage = ['library', 'projects', 'plugins', 'explore', 'scheduled'].includes(s.view.n)
  const title = proj ? '' : s.view.n === 'home' ? (s.mode === 'code' ? 'Nueva sesión' : '') : s.view.n === 'conv' ? conv?.title ?? '' : ''
  const ctxLeft = s.docked ? s.sw + 20 : 157
  const appMenu = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, [
    { label: 'Nueva sesión', kbd: 'Ctrl+N', onClick: () => go({ n: 'home' }) }, { label: 'Buscar', kbd: 'Ctrl+K', onClick: () => openModal({ k: 'search', tab: 'Todo' }) }, { label: 'Configuración', kbd: 'Ctrl+,', onClick: () => openModal({ k: 'settings', s: 'Cuenta' }) }, { sep: true },
    { label: 'Ver', items: [{ label: 'Alternar barra lateral', kbd: 'Ctrl+B', onClick: toggleSidebar }, { label: 'Alternar panel lateral', kbd: 'Ctrl+.', onClick: () => togglePanel() }, { label: 'Tema claro', onClick: () => set({ theme: 'light' }) }, { label: 'Tema oscuro', onClick: () => set({ theme: 'dark' }) }, { label: 'Tema del sistema', onClick: () => set({ theme: 'system' }) }] },
    { label: 'Ayuda', items: [{ label: 'Atajos de teclado', kbd: 'Ctrl+/', onClick: () => openModal({ k: 'shortcuts' }) }, { label: 'Novedades', onClick: () => openModal({ k: 'whatsnew' }) }] }, { sep: true }, { label: 'Salir', onClick: () => window.close() }], 240)
  return <>
    <div className="tb">
      {(s.panel || (act && s.view.n === 'conv' && s.mode === 'code')) && <div className="tbline" style={{ left: s.docked ? s.sw : 0 }} />}
      <div className="tb-left">
        <IB icon="menu" tip="Menú" onClick={appMenu} s={15} />
        <IB icon="panelL" tip={s.docked || s.drawer ? 'Ocultar barra lateral' : 'Mostrar barra lateral'} kbd="Ctrl+B" onClick={toggleSidebar} s={16} />
        <IB icon="back" tip="Atrás" kbd="Alt+←" disabled={!s.h} onClick={back} s={14} /><IB icon="fwd" tip="Adelante" kbd="Alt+→" disabled={!s.f} onClick={forward} s={14} />
      </div>
      <div className="drag" style={{  marginRight: 0, marginLeft: sbVisible ? Math.max(0, (s.narrow ? Math.min(390, innerWidth * 0.85) : s.sw) - 140) : 0 }} />
      {!isProj && !isPage && <div className="tb-right">
        {s.mode === 'code' && !s.narrow && !s.panel && <button className="link" onClick={() => openModal({ k: 'whatsnew' })}>Novedades</button>}
        {s.view.n === 'conv' && s.mode === 'code' && <button className="ib" style={{ width: 'auto', padding: '0 8px', gap: 6, display: 'flex', alignItems: 'center', whiteSpace: 'nowrap' }} onClick={() => openModal({ k: 'share', id: (s.view as any).id })}><Icon n="share" s={15} />{!s.narrow && 'Compartir'}</button>}
        {s.view.n === 'conv' && (s.mode === 'code' ? <IB icon="list" tip="Panel de actividad" on={act} onClick={actToggle} /> : <IB icon="list" tip="Esquema de la conversación" onClick={() => toast('Esquema de la conversación')} />)}{s.view.n === 'home' && s.mode === 'chat' && <IB icon="user" tip="Chat temporal" onClick={() => toast('Chat temporal activado')} />}
        <IB icon="panelR" tip={s.panel ? 'Ocultar panel lateral' : 'Mostrar panel lateral'} kbd="Ctrl+." on={s.panel} onClick={() => togglePanel()} tipr />
      </div>}
    </div>
    {!sbVisible || !s.drawer ? null : null}
    {title && !s.drawer && <div className="ctx" style={{ left: ctxLeft, ...(s.narrow ? { right: 260, maxWidth: 'none' } : {}) }}>
      {s.docked && <span style={{ position: 'absolute', left: -20, top: 12, bottom: 12 }} />}
      {proj && <PIcon p={proj} s={26} />}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', color: proj ? 'var(--fg)' : undefined }}>{title}</span>
      {proj && <button className="ib" aria-label="Opciones del proyecto" style={{ color: "var(--muted)" }} onClick={e => openMenu(e.currentTarget, [{ icon: "pin", label: proj.pinned ? "Desfijar" : "Fijar", onClick: () => updateProject(proj.id, { pinned: !proj.pinned }) }, { icon: "gear2", label: "Configuración del proyecto", onClick: () => openModal({ k: "projectEdit", id: proj.id, s: "General" }) }, { sep: true }, { icon: "trash", label: "Eliminar", danger: true, onClick: () => openModal({ k: "delete", id: proj.id, what: "project" }) }], 240)}><Icon n="more" s={15} /></button>}
      {conv && <button className="ib" aria-label="Opciones" style={{ color: 'var(--muted)' }} onClick={e => convMenu(e, conv)}><Icon n="more" s={15} /></button>}
    </div>}
  </>
}
export const convMenu = (e: React.MouseEvent | { currentTarget: HTMLElement }, c: Conv) => openMenu((e as any).currentTarget, [
  { icon: 'pin', label: c.pinned ? 'Desfijar' : 'Fijar', onClick: () => updateConv(c.id, { pinned: !c.pinned }) }, { icon: 'edit', label: 'Cambiar nombre', onClick: () => openModal({ k: 'rename', id: c.id, value: c.title }) },
  { icon: 'projects', label: 'Agregar al proyecto', items: useProjectsFor(c) }, { icon: 'share', label: 'Compartir', onClick: () => openModal({ k: 'share', id: c.id }) }, { sep: true },
  { icon: 'file', label: 'Archivar', onClick: () => { updateConv(c.id, { archived: true }); toast('Archivado') } }, { icon: 'trash', label: 'Eliminar', danger: true, onClick: () => openModal({ k: 'delete', id: c.id, what: 'conv' }) }], 220)
function useProjectsFor(c: Conv) { return (window as any).__projects?.map((p: any) => ({ label: p.name, checked: c.projectId === p.id, onClick: () => updateConv(c.id, { projectId: c.projectId === p.id ? undefined : p.id }) })) ?? [] }

function Item({ c, on, sm, indent }: { c: Conv; on: boolean; sm?: boolean; indent?: boolean }) {
  return <div className={'item' + (on ? ' on' : '') + (sm ? ' small' : '') + (indent ? ' indent' : '')} tabIndex={0} onClick={() => go({ n: 'conv', id: c.id })} onKeyDown={e => e.key === 'Enter' && go({ n: 'conv', id: c.id })}
    onContextMenu={e => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, [{ label: c.pinned ? 'Desfijar' : 'Fijar', onClick: () => updateConv(c.id, { pinned: !c.pinned }) }, { label: 'Cambiar nombre', onClick: () => openModal({ k: 'rename', id: c.id, value: c.title }) }, { label: 'Archivar', onClick: () => updateConv(c.id, { archived: true }) }, { label: 'Eliminar', danger: true, onClick: () => openModal({ k: 'delete', id: c.id, what: 'conv' }) }], 200) }}>
    <span className="t">{c.title}</span>{c.warn && <Icon n="warn" s={15} style={{ color: 'var(--muted)' }} />}
    <button className="dots" aria-label="Opciones" onClick={e => { e.stopPropagation(); convMenu(e, c) }}><Icon n="more" s={15} /></button>
  </div>
}

export function Sidebar() {
  const s = useS(x => x); const docked = isDocked(s); const narrow = isNarrow(s)
  ;(window as any).__projects = s.projects
  if (!docked && !(narrow && s.drawerOpen)) return null
  const code = s.mode === 'code'; const v = s.view
  const R = ({ icon, label, to, badge, node }: { icon?: string; label: string; to: any; badge?: string; node?: React.ReactNode }) => {
    const on = v.n === to.n || (to.n === 'projects' && v.n === 'project') || (to.n === 'home' && v.n === 'home' && !!node === false && label === 'Crear')
    return <button className={'row' + (on ? ' on' : '')} onClick={() => to.fn ? to.fn() : go(to)}>{node ?? <Icon n={icon!} s={16} />}<span className="lbl">{label}</span>{badge && <span className="badge">{badge}</span>}</button>
  }
  const pinned = s.convs.filter(c => c.kind === (code ? 'code' : 'chat') && c.pinned && !c.archived)
  const pinnedProj = !code ? s.projects.filter(p => p.pinned) : []
  const list = s.convs.filter(c => c.kind === (code ? 'code' : 'chat') && !c.pinned && !c.archived).sort((a, b) => b.updated - a.updated)
  const groups = code ? ENV_GROUPS(list) : []
  const sec = (k: string, label: string, right?: React.ReactNode) => <button className="sec" onClick={() => set(x => ({ collapsed: { ...x.collapsed, [k]: !x.collapsed[k] } }))}>{label}<Icon n={s.collapsed[k] ? 'chevR' : 'chevD'} s={11} /><span className="sp" />{right}</button>
  return <>
    {narrow && <div className="scrim" onMouseDown={() => set({ drawerOpen: false })} />}
    <aside className={'sidebar' + (narrow ? ' drawer' : '')} style={{ width: narrow ? Math.min(390, innerWidth * 0.85) : s.sidebarW }} aria-label="Barra lateral">
      <div className="sb-top"><div className="mode" role="tablist">
        <button className={s.mode === 'chat' ? 'on' : ''} role="tab" aria-selected={s.mode === 'chat'} data-tip="Chat" onClick={() => setMode('chat')}><Icon n="chat" s={16} /></button>
        <button className={s.mode === 'code' ? 'on' : ''} role="tab" aria-selected={s.mode === 'code'} data-tip="Code" onClick={() => setMode('code')}><Icon n="code" s={16} /></button></div></div>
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
        {!s.collapsed.pinned && <>{pinnedProj.map(p => <button key={p.id} className="item" onClick={() => go({ n: 'project', id: p.id })}><Icon n="projects" s={15} style={{ color: 'var(--green)' }} /><span className="t">{p.name}</span></button>)}{pinned.map(c => <Item key={c.id} c={c} on={v.n === 'conv' && v.id === c.id} sm={code} />)}</>}
        <div style={{ height: 14 }} />
        {code ? groups.map(([env, cs]) => <div key={env}>
          <button className="sec" style={{ color: 'var(--fg)', fontWeight: 400, fontSize: 13 }} onClick={() => set(x => ({ collapsed: { ...x.collapsed, ['g' + env]: !x.collapsed['g' + env] } }))}>{env}<Icon n={s.collapsed['g' + env] ? 'chevR' : 'chevD'} s={11} /></button>
          {!s.collapsed['g' + env] && cs.map(c => <Item key={c.id} c={c} sm indent on={v.n === 'conv' && v.id === c.id} />)}</div>)
          : <>{sec('recents', 'Recientes', <span className="ib" style={{ width: 24, height: 24 }} role="button" aria-label="Filtrar" onClick={e => { e.stopPropagation(); openMenu(e.currentTarget as HTMLElement, [{ label: 'Todos los chats', checked: true }, { label: 'Solo proyectos' }, { label: 'Favoritos' }], 200) }}><Icon n="filter" s={14} /></span>)}
            {!s.collapsed.recents && <>{list.slice(0, 5).map(c => <Item key={c.id} c={c} on={v.n === 'conv' && v.id === c.id} />)}<button className="viewall" onClick={() => openModal({ k: 'search', tab: 'Sesiones' })}>Ver todo</button></>}</>}
      </div>
      <div className="sb-foot">
        <button className="user" aria-label="Menú de usuario" onClick={e => openMenu(e.currentTarget, [
          { header: 'chris@ejemplo.com' }, { icon: 'gear2', label: 'Configuración', kbd: 'Ctrl+,', onClick: () => openModal({ k: 'settings', s: 'Cuenta' }) }, { icon: 'gauge', label: 'Uso', trail: '93% · reinicio vie', onClick: () => openModal({ k: 'settings', s: 'Uso' }) },
          { icon: 'globe', label: 'Idioma', onClick: () => toast('Idioma: Español') }, { icon: 'help', label: 'Ayuda', items: [{ label: 'Atajos de teclado', kbd: 'Ctrl+/', onClick: () => openModal({ k: 'shortcuts' }) }, { label: 'Novedades', onClick: () => openModal({ k: 'whatsnew' }) }, { label: 'Enviar comentarios', onClick: () => openModal({ k: 'feedback' }) }] }, { icon: 'chat', label: 'Enviar comentarios', onClick: () => toast('Comentarios (simulado)') },
          { sep: true },
          { icon: 'up', label: 'Mejorar plan', onClick: () => openModal({ k: 'upgrade' }) }, { icon: 'devices', label: 'Obtén apps y extensiones', onClick: () => toast('Abriría claude.com/download') }, { icon: 'key', label: 'Compartir pases de invitado', onClick: () => toast('Pases de invitado (simulado)') }, { icon: 'key', label: 'Obtener claves de API', ext: true, onClick: () => toast('Abriría console.anthropic.com') }, { sep: true },
          { icon: 'logout', label: 'Cerrar sesión', onClick: () => toast('Sesión simulada') }], 272, true)}>
          <span className="av">{USER.initials}</span><span>{USER.name} <span style={{ color: 'var(--muted)', fontSize: 13 }}>· {USER.plan}</span></span><Icon n="chevD" s={12} /></button>
        <div className="sp" />
        {code ? <span className="redring" title="Estado" /> : <IB icon="deviceUp" tip="Conectar dispositivo" onClick={() => toast('Dispositivos conectados: 1')} />}
      </div>
      {docked && <div className="resizer" onMouseDown={e => { const mv = (ev: MouseEvent) => set({ sidebarW: Math.max(240, Math.min(480, ev.clientX)) }); const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up) }; addEventListener('mousemove', mv); addEventListener('mouseup', up) }} onDoubleClick={() => set({ sidebarW: 320 })} />}
    </aside></>
}
function ENV_GROUPS(list: Conv[]): [string, Conv[]][] { const m = new Map<string, Conv[]>(); list.forEach(c => { const k = c.env ?? 'Sin proyecto'; m.set(k, [...(m.get(k) ?? []), c]) }); return [...m.entries()] }
