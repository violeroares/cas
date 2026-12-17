import { DefaultModelSetting, ProvidersSettings } from './CatalogSettings'
import { EnvModal } from './EnvModal'
import { EnvEditor } from './EnvEditor'
import { FolderSettings } from './FolderSettings'
import './settings-dark.css'
import { NewProject } from './NewProject'
import { useState, type ReactNode } from 'react'
import { Icon } from '../icons'
import { USER, PERMS } from '../data'
import { closeModal, createConv, deleteConv, getState, go, openMenu, openModal, set, setPref, toast, updateConv, updateProject, useS } from '../store'
import { Overlay, Toggle } from './ui'
import { ProjectSettings } from '../views/Project'
import type { Theme } from '../types'

export function SearchModal({ tab }: { tab: string }) {
  const convs = useS(s => s.convs); const projects = useS(s => s.projects); const arts = useS(s => s.scheduled)
  const [q, setQ] = useState(''); const [t, setT] = useState(tab); const [sel, setSel] = useState(0)
  const l = q.toLowerCase(); const TABS = ['Todo', 'Artefactos', 'Sesiones', 'Code', 'Proyectos', 'Programadas']
  const fromC = (c: typeof convs[0]) => ({ icon: c.kind === 'code' ? 'code' : c.kind === 'duet' ? 'chat' : 'chat', label: c.title, hint: c.env, run: () => go({ n: 'conv', id: c.id }, c.kind === 'code' ? 'code' : 'chat') })
  let items: { icon: string; label: string; hint?: string; run: () => void }[] = []
  const cs = convs.filter(c => !c.archived && c.title.toLowerCase().includes(l)).sort((a, b) => b.updated - a.updated)
  if (t === 'Todo' || t === 'Sesiones') items.push(...cs.map(fromC))
  if (t === 'Code') items.push(...cs.filter(c => c.kind === 'code').map(fromC))
  if (t === 'Todo' || t === 'Proyectos') items.push(...projects.filter(p => p.name.toLowerCase().includes(l)).map(p => ({ icon: 'projects', label: p.name, run: () => go({ n: 'project', id: p.id }, 'chat') })))
  if (t === 'Programadas') items.push(...arts.map(x => ({ icon: 'clock', label: x.name, hint: x.when, run: () => go({ n: 'scheduled' }) })))
  const actions = t === 'Todo' && !q ? [{ icon: 'chat', label: 'Nueva sesión', run: () => go({ n: 'home' }) }] : []
  const all: { icon: string; label: string; hint?: string; run: () => void }[] = [...items.slice(0, 9), ...actions]
  const run = (i: number) => { all[i]?.run(); closeModal() }
  return <Overlay><div className="modal search" role="dialog" aria-label="Buscar">
    <div className="in"><input autoFocus placeholder="Buscar" value={q} onChange={e => { setQ(e.target.value); setSel(0) }}
      onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, all.length - 1)) } if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(0, sel - 1)) } if (e.key === 'Enter') run(sel) }} />
      <button className="ib" aria-label="Cerrar" onClick={closeModal}><Icon n="x" s={16} /></button></div>
    <div className="stabs">{TABS.map(x => <button key={x} className={x === t ? 'on' : ''} onClick={() => { setT(x); setSel(0) }}>{x}</button>)}</div>
    <div className="slist">{!q && <h4>Recientes</h4>}
      {all.slice(0, items.slice(0, 9).length).map((it, i) => <button key={i} className={'sr' + (i === sel ? ' on' : '')} onMouseEnter={() => setSel(i)} onClick={() => run(i)}><Icon n={it.icon} s={16} /><span className="t">{it.label}{it.hint && <span className="h"> · {it.hint}</span>}</span>{i === sel && <span className="ent"><Icon n="send" s={13} style={{ transform: 'rotate(90deg)' }} /></span>}</button>)}
      {items.length === 0 && <div className="empty">Sin resultados</div>}
      {actions.length > 0 && <><h4>Acciones</h4>{actions.map((a, k) => { const i = items.slice(0, 9).length + k; return <button key={k} className={'sr' + (i === sel ? ' on' : '')} onMouseEnter={() => setSel(i)} onClick={() => run(i)}><Icon n={a.icon} s={16} /><span className="t">{a.label}</span></button> })}</>}</div>
    <div className="shint"><span>Cerrar<kbd>Esc</kbd></span><span>Cambiar tipo<kbd>←</kbd><kbd>→</kbd></span><span>Filtros<kbd>/</kbd></span><span>Acciones<kbd>Alt</kbd><kbd>↵</kbd></span><span className="r">Redactar<kbd>Tab</kbd></span></div>
  </div></Overlay>
}

const NAV: (string | [string, string])[][] = [[['General', 'cog'], ['Cuenta', 'user'], ['Facturación', 'card'], ['Uso', 'gauge']], [['Apariencia', 'palette'], ['Tu CAS', 'bellhop'], ['Capacidades', 'bag'], ['Notificaciones', 'bell'], ['Privacidad', 'shield'], ['Bienestar', 'heart']], [['Proveedores', 'plugin'], ['Plugins', 'plugin'], ['Code', 'code']], [['Aplicación de escritorio', 'monitor']]] as any
const Row = ({ t, d, children, sub }: { t: ReactNode; d?: ReactNode; children?: ReactNode; sub?: boolean }) => <div className={'setrow' + (sub ? ' cs-sub' : '')}><div className="tx">{t}{d && <small>{d}</small>}</div>{children}</div>
const Dd = ({ value, opts, on }: { value: string; opts: string[]; on: (v: string) => void }) => <button className="dd" onClick={e => openMenu(e.currentTarget, opts.map(o => ({ label: o, checked: o === value, onClick: () => on(o) })), 230)}>{value}<Icon n="chevD" s={12} /></button>

// Configuración → Code según Claude Desktop. Las filas del prototipo conservan su preferencia; las
// filas nuevas sin servicio en CAS quedan deshabilitadas y apagadas, sin simular su funcionamiento.
const Badge = ({ children }: { children: ReactNode }) => <span className="cs-badge">{children}</span>
const Hint = () => <span className="cs-hint" aria-hidden="true"><Icon n="help" s={13} /></span>
const Off = ({ label }: { label: string }) => <Toggle on={false} disabled label={label + ' (todavía no disponible)'} onChange={() => {}} />
const Sel = ({ value, label }: { value: string; label: string }) => <button type="button" className="cs-sel" disabled aria-label={label + ': ' + value + ' (todavía no disponible)'}>{value}<Icon n="chevD" s={12} /></button>
const Soon = ({ children, label }: { children: ReactNode; label: string }) => <button type="button" className="btn" disabled aria-label={label + ' (todavía no disponible)'}>{children}</button>
const VIEWS = ['Normal', 'Enfoque', 'Pensamiento', 'Detallada']

function CodeSettings() {
  const p = useS(s => s.prefs); const def = useS(s => s.defaults)
  const T = ({ k, t, d }: { k: string; t: ReactNode; d?: ReactNode }) => <Row t={t} d={d}><Toggle on={!!p[k]} onChange={v => setPref(k, v)} /></Row>
  return <div className="cs">
    <h3>Tu configuración</h3>
    <Row t={<>Instrucciones personales<Badge>Solo local</Badge></>}><Soon label="Editar instrucciones personales">Editar</Soon></Row>
    <Row t="Estilo de salida"><Sel value="Predeterminado" label="Estilo de salida" /></Row>
    <Row t={<>settings.json<Badge>Solo local</Badge></>}><Soon label="Editar settings.json">Editar</Soon></Row>
    <h3 className="sec2">Code</h3>
    <Row t="Modo de permisos predeterminado"><Dd value={def.perm} opts={PERMS.map(x => x.id)} on={v => set({ defaults: { ...def, perm: v } })} /></Row>
    <Row t="Prefijo de rama"><input className="input" style={{ width: 220 }} aria-label="Prefijo de rama" value={p.branchPrefix} onChange={e => setPref('branchPrefix', e.target.value)} /></Row>
    <Row t="Etiquetar sesiones por estado" d="Aumenta un poco tu uso."><Off label="Etiquetar sesiones por estado" /></Row>
    <Row t="Vista de transcripción predeterminada"><div className="cs-seg" role="radiogroup" aria-label="Vista de transcripción predeterminada (todavía no disponible)">{VIEWS.map(v => <button key={v} type="button" role="radio" aria-checked={v === 'Normal'} className={v === 'Normal' ? 'on' : ''} disabled>{v}</button>)}</div></Row>
    <Row t="Tema y fuente de código"><button className="btn" onClick={() => openModal({ k: 'settings', s: 'Apariencia' })}>Abrir Apariencia</button></Row>
    <Row t="Importar desde otro editor"><Soon label="Importar desde otro editor">Abrir</Soon></Row>
    <Row t="Memoria" d="Administra lo que CAS recuerda."><button className="btn" onClick={() => openModal({ k: 'settings', s: 'Tu CAS' })}>Abrir configuración de memoria</button></Row>
    <Row t="Inicios de sesión de Code"><button className="btn" onClick={() => openModal({ k: 'settings', s: 'Cuenta' })}>Abrir Cuenta</button></Row>
    <Row t={<>Flujos de trabajo dinámicos<Badge>Solo local</Badge></>} d="Permite que CAS ejecute varios agentes a la vez en tareas complejas. Consume tu uso más rápido."><Off label="Flujos de trabajo dinámicos" /></Row>
    <Row t={<>Sugerencias de prompts<Badge>Solo local</Badge></>} d="Aumenta un poco tu uso."><Off label="Sugerencias de prompts" /></Row>
    <Row t={<>Resumen y próximos pasos<Badge>Solo local</Badge></>}><Off label="Resumen y próximos pasos" /></Row>
    <Row t={<>Cuando pides una tarea no relacionada<Badge>Solo local</Badge></>}><Sel value="Pregúntame" label="Cuando pides una tarea no relacionada" /></Row>
    <T k="keepAwake" t="Mantener el equipo activo durante tareas" />
    <h3 className="sec2">Pull requests</h3>
    <Row t={<>Abrir pull requests automáticamente<Badge>Solo en la nube</Badge></>}><Sel value="Desactivado" label="Abrir pull requests automáticamente" /></Row>
    <Row t={<>Corrección automática de pull requests<Hint /></>} d="CAS hace push de correcciones y puede publicar comentarios en tu nombre. En los proyectos, la corrección automática puede estar activada aunque esta opción esté desactivada."><Off label="Corrección automática de pull requests" /></Row>
    <T k="autoArchive" t="Archivar automáticamente las sesiones al fusionar o cerrar el PR" d="Puede eliminar archivos que Git no rastrea." />
    <h3 className="sec2">Herramientas que CAS puede usar<Badge>Solo local</Badge></h3>
    <Row t="Permitir que CAS use el navegador integrado"><Off label="Permitir que CAS use el navegador integrado" /></Row>
    <Row sub t="Abrir automáticamente los archivos que escribe CAS"><Off label="Abrir automáticamente los archivos que escribe CAS" /></Row>
    <Row sub t="Conservar cookies" d="Con la opción Compartidas, todas las sesiones y Cowork usan los mismos inicios de sesión."><Sel value="Hasta salir" label="Conservar cookies" /></Row>
    <Row sub t="Sitios permitidos"><Soon label="Administrar sitios permitidos">Administrar</Soon></Row>
    <h3 className="sec2">Desarrollo local<Badge>Solo local</Badge></h3>
    <Row t="Permitir modo de omisión de permisos" d={<>Omite todas las comprobaciones de permisos. Implica riesgo de pérdida de datos, daños en el sistema o exfiltración de datos, por ejemplo, mediante inyección de prompts. <button type="button" className="cs-link" disabled>Ver las prácticas recomendadas para un uso seguro</button></>}><Off label="Permitir modo de omisión de permisos" /></Row>
    <Row t="Archivar sesiones inactivas" d="Los cambios sin confirmar se conservan por un tiempo limitado."><Sel value="Nunca" label="Archivar sesiones inactivas" /></Row>
    <Row t={<>Ubicación del worktree<Hint /></>}><Sel value="Dentro del proyecto" label="Ubicación del worktree" /></Row>
    <T k="hooks" t="Permitir hooks del proyecto" />
    <h3 className="sec2">Remote Control</h3>
    <Row t="Usar Remote Control desde tu celular y otros dispositivos" d="Las sesiones nuevas pueden editar archivos y ejecutar comandos en estas carpetas. Los detalles de la computadora, las carpetas y los repositorios se envían a Anthropic. Cualquier dispositivo con sesión iniciada en tu cuenta también puede permitir que CAS vea, haga clic y escriba en aplicaciones y sitios web de esta computadora, incluso en Chrome, y que tome el control de esta pantalla, durante un máximo de 24 horas."><Sel value="Continuar e iniciar" label="Usar Remote Control desde tu celular y otros dispositivos" /></Row>
    <T k="remote" t="Control remoto por defecto" />
    <FolderSettings />
    <Row t="Permitir sesiones sin carpeta" d="Pueden ejecutar comandos y usar archivos en cualquier parte de esta computadora."><Off label="Permitir sesiones sin carpeta" /></Row>
  </div>
}

export function SettingsModal({ section }: { section: string }) {
  const p = useS(s => s.prefs); const theme = useS(s => s.theme); const def = useS(s => s.defaults); const plugins = useS(s => s.plugins); const [q, setQ] = useState('')
  const T = ({ k, t, d }: { k: string; t: ReactNode; d?: ReactNode }) => <Row t={t} d={d}><Toggle on={!!p[k]} onChange={v => setPref(k, v)} /></Row>
  const body: Record<string, ReactNode> = {
    Cuenta: <><h3>Perfil</h3>
      <Row t="Foto de perfil"><span className="av" style={{ width: 46, height: 46, fontSize: 14 }}>CO</span></Row>
      <Row t="Nombre completo"><input className="input" style={{ width: 260 }} value={p.fullName} onChange={e => setPref('fullName', e.target.value)} /></Row>
      <Row t="¿Cómo quieres que CAS te llame?"><input className="input" style={{ width: 260 }} value={p.callMe} onChange={e => setPref('callMe', e.target.value)} /></Row>
      <T k="greet" t="Saludarte por tu nombre en esta aplicación" /><Row t="¿Qué describe mejor tu trabajo?"><Dd value={p.work} opts={['Seleccionar', 'Desarrollo', 'Diseño', 'Investigación', 'Otro']} on={v => setPref('work', v)} /></Row>
      <Row t="ID de la organización"><span className="gray" style={{ color: 'var(--muted)' }}>a1b2c3d4-0000-0000-0000-000000000000</span></Row>
      <h3 className="sec2">Verificación en dos pasos</h3><div style={{ color: 'var(--muted)', fontSize: 13 }}>Te enviaremos un código por SMS a tu teléfono para confirmar tu identidad cuando inicies sesión.</div>
      <Row t="Códigos por mensaje de texto" d={p.twoStep ? 'Activado' : 'Desactivado'}><button className="btn" onClick={() => { setPref('twoStep', !p.twoStep); toast(p.twoStep ? 'Desactivado' : 'Activado') }}>Configurar</button></Row>
      <div className="setrow" style={{ border: 0, paddingTop: 22 }}><b className="tx" style={{ fontSize: 15 }}>Dónde tienes la sesión iniciada</b><button className="btn" onClick={() => toast('Sesiones cerradas')}>Cerrar sesión en todos los dispositivos</button></div>
      <table className="tbl"><thead><tr><th>Dispositivo</th><th>Ubicación</th><th>Inicio de sesión</th><th>Última actividad</th></tr></thead><tbody>
        <tr><td>Claude Duet (iOS)</td><td /><td>12 dic, 3:20 p.m.</td><td>13 dic, 2:47 p.m.</td></tr><tr><td>Chris Agent Studio (Windows)<br /><span className="cur">Actual</span></td><td /><td>5 dic, 5:08 p.m.</td><td>15 dic, 4:54 p.m.</td></tr></tbody></table></>,
    Facturación: <><h3>Plan</h3><Row t="Claude Pro" d="20 USD / mes · se renueva el 5 de enero"><button className="btn" onClick={() => openModal({ k: 'upgrade' })}>Mejorar plan</button></Row><Row t="Método de pago" d="Visa terminada en 4242"><button className="btn" onClick={() => toast('Simulado')}>Actualizar</button></Row><Row t="Créditos de uso" d="Se usan cuando alcanzas tu límite"><button className="btn" onClick={() => toast('Simulado')}>Comprar</button></Row><Row t="Facturas"><button className="btn" onClick={() => toast('Descarga simulada')}>Ver historial</button></Row></>,
    Uso: <><div style={{ display: 'flex', gap: 10, alignItems: 'baseline' }}><h3>Tu uso</h3><span style={{ color: 'var(--muted)' }}>Pro</span></div><b>Atención. A este ritmo, alcanzarás tu límite esta noche, antes del restablecimiento del viernes.</b>
      <div style={{ display: 'flex', gap: 8, margin: '14px 0 18px' }}><button className="btn dark" style={{ height: 40 }} onClick={() => openModal({ k: 'upgrade' })}>Mejorar plan</button><button className="btn" style={{ height: 40 }} onClick={() => toast('Simulado')}>Comprar créditos de uso</button></div>
      {[['Sesión actual', 'Comienza con tu primer mensaje', 0, false], ['Esta semana', 'Se restablece el viernes, 7:00 a.m.', 93, false]].map(([a, b, v]) => <div key={a as string} className="setrow" style={{ borderTop: '1px solid var(--bd2)' }}><div className="tx" style={{ maxWidth: 230 }}>{a}<small>{b}</small></div><div className="bar"><i style={{ width: v + '%' }} /></div><span style={{ width: 40, textAlign: 'right', color: (v as number) > 80 ? 'var(--red)' : undefined }}>{v}%</span></div>)}
      <h3 className="sec2">Uso que cubrimos por ti</h3><div style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 8 }}>Este uso proviene de créditos promocionales, por lo que no cuenta para tu límite de 5 horas ni para el semanal.</div>
      {[['Crédito de Claude Duet', 'Se restablece el vie, 7:00 a.m.', 4, 'USD 21.05 / USD 500 usados'], ['Límite de 24 horas', 'Se restablece el mié, 7:33 p.m.', 1, 'USD 0.40 / USD 75 usados']].map(([a, b, v, c]) => <div key={a as string} className="setrow"><div className="tx" style={{ maxWidth: 230 }}>{a}<small>{b}</small></div><div className="bar blue"><i style={{ width: v + '%' }} /></div><span style={{ width: 150, textAlign: 'right', color: 'var(--muted)' }}>{c}</span></div>)}
      <h3 className="sec2">El límite se restablece</h3><div className="empty"><Icon n="refresh" s={22} /><div style={{ fontWeight: 600, color: 'var(--fg)', marginTop: 10 }}>No hay restablecimientos por ahora</div>Cuando obtengas uno, aparecerá aquí con su fecha de vencimiento.</div></>,
    Apariencia: <><h3>General</h3>
      <Row t="Tema"><div className="seg3">{([['system', 'monitor'], ['light', 'sun'], ['dark', 'moon']] as [Theme, string][]).map(([k, ic]) => <button key={k} className={theme === k ? 'on' : ''} aria-label={k} onClick={() => set({ theme: k })}><Icon n={ic} s={16} /></button>)}</div></Row>
      <Row t="Fuente de la interfaz"><Dd value={p.uiFont} opts={['Predeterminada · Sistema', 'Serif', 'Monoespaciada']} on={v => setPref('uiFont', v)} /></Row>
      <Row t="Fuente de las respuestas"><Dd value={p.respFont} opts={['Coincidir con la interfaz', 'Serif', 'Sans']} on={v => setPref('respFont', v)} /></Row>
      <Row t="Ancho de la conversación"><Dd value={p.width} opts={['Estrecho', 'Ancho']} on={v => setPref('width', v)} /></Row>
      <Row t="Zoom"><Dd value={p.zoom} opts={['90%', '100%', '110%', '125%']} on={v => { setPref('zoom', v); (window as any).desktop?.setZoom(parseInt(v) / 100) }} /></Row>
      <h3 className="sec2">Accesibilidad</h3>
      <Row t="Movimiento"><Dd value={p.motion} opts={['Sistema', 'Reducido', 'Completo']} on={v => setPref('motion', v)} /></Row><Row t="Contraste"><Dd value={p.contrast} opts={['Sistema', 'Normal', 'Alto']} on={v => setPref('contrast', v)} /></Row>
      <Row t="Mensajes emergentes"><Dd value={p.toasts} opts={['Cerrar automáticamente', 'Mantener abiertos']} on={v => setPref('toasts', v)} /></Row>
      <T k="virtual" t="Conversaciones dinámicas (virtualización)" d="Los lectores de pantalla no pueden acceder a los mensajes que no están cargados. Para acceder al esquema completo de cualquier conversación, presiona Ctrl K y escribe “Esquema de la conversación”." />
      <T k="scrollSend" t="Desplazarse al final al enviar" d="Desactiva esta opción para quedarte en la parte que estás leyendo." /><T k="hotkeys" t="Atajos de una sola tecla" d="Empieza a escribir en cualquier lugar para redactar un mensaje y presiona / para buscar en una lista." /></>,
    'Tu CAS': <><h3>Tu CAS</h3><Row t="Instrucciones personales" d="Preferencias para tus chats"><span /></Row><textarea className="input" placeholder="Ej.: responde de forma concisa y con ejemplos…" value={p.instr} onChange={e => setPref('instr', e.target.value)} /><T k="memory" t="Memoria" d="Recordar detalles de tus chats" /><Row t="Borrar memoria"><button className="btn danger" onClick={() => toast('Memoria borrada')}>Borrar</button></Row></>,
    Capacidades: <><h3>Capacidades</h3><T k="webSearch" t="Búsqueda web" /><T k="artifacts" t="Artefactos" d="Crea contenido interactivo junto al chat" /><T k="thinking" t="Pensamiento extendido" />
    </>,
    Proveedores: <ProvidersSettings />,
    General: <><h3>General</h3><DefaultModelSetting /></>,
    Notificaciones: <><h3>Notificaciones</h3><T k="notif" t="Notificaciones de escritorio" d="Avisar cuando una respuesta termine" /><T k="sound" t="Sonidos" /><Row t="Probar notificación"><button className="btn" onClick={() => (window as any).desktop?.notify('CAS', 'Notificación de prueba')}>Enviar prueba</button></Row></>,
    Privacidad: <><h3>Privacidad</h3><T k="trainData" t="Ayudar a mejorar Chris Agent Studio" d="Permitir el uso de tus chats para entrenamiento" /><T k="location" t="Metadatos de ubicación" /><Row t="Exportar datos"><button className="btn" onClick={() => toast('Exportación solicitada')}>Exportar</button></Row><Row t="Eliminar todos los chats"><button className="btn danger" onClick={() => { set(s => ({ convs: s.convs.filter(c => c.kind !== 'chat') })); toast('Chats eliminados') }}>Eliminar</button></Row></>,
    Bienestar: <><h3>Bienestar</h3><T k="breaks" t="Recordatorios de descanso" d="Sugerir pausas durante sesiones largas" /></>,
    Plugins: <><h3>Plugins</h3>{plugins.map(x => <Row key={x.id} t={x.name} d={x.desc}><Toggle on={x.on} onChange={v => set(s => ({ plugins: s.plugins.map(y => y.id === x.id ? { ...y, on: v } : y) }))} /></Row>)}</>,
    Code: <CodeSettings />,
    'Aplicación de escritorio': <><h3>Aplicación de escritorio</h3><T k="startup" t="Iniciar con el sistema" /><T k="tray" t="Icono en la bandeja" /><T k="quick" t="Entrada rápida" d="Atajo: Ctrl+Alt+Espacio" /><T k="autoUpdate" t="Actualizaciones automáticas" /><Row t="Versión" d="19.28495.1"><button className="btn" onClick={() => toast('Estás al día')}>Buscar actualizaciones</button></Row></>,
  }
  const cur = section === 'Modelos' ? 'Proveedores' : section === 'desktop' ? 'Aplicación de escritorio' : section
  const filt = (n: string) => !q || n.toLowerCase().includes(q.toLowerCase())
  return <Overlay><div className="modal setm" role="dialog" aria-label="Configuración">
    <div className="hd"><span>Configuración</span><button className="ib" aria-label="Cerrar" onClick={closeModal}><Icon n="x" s={16} /></button></div>
    <div className="bd"><nav className="snav" aria-label="Secciones"><label className="srch"><Icon n="search" s={15} /><input placeholder="Buscar" value={q} onChange={e => setQ(e.target.value)} /></label>
      {NAV.map((g, i) => <div key={i}>{i > 0 && <hr />}{g.map(([n, ic]) => filt(n as string) && <button key={n as string} className={'row' + (n === cur ? ' on' : '')} onClick={() => openModal({ k: 'settings', s: n as string })}><Icon n={ic as string} s={16} /><span>{n}</span></button>)}</div>)}
      <button className="api" onClick={() => openModal({ k: 'settings', s: 'Proveedores' })}><span>Claves de API</span><Icon n="chevR" s={14} /></button></nav>
      <div className="scont">{body[cur]}</div></div></div></Overlay>
}

function Form({ title, fields, ok, onOk, children }: { title: string; fields: { l: string; opt?: boolean; ph: string; area?: boolean; v?: string }[]; ok: string; onOk: (v: string[]) => void; children?: ReactNode }) {
  const [v, setV] = useState(fields.map(f => f.v ?? ''))
  return <Overlay><div className="modal mdl" style={{ width: 'min(500px,100%)' }} role="dialog" aria-label={title}><div className="hr"><h2>{title}</h2><button className="ib" onClick={closeModal} aria-label="Cerrar"><Icon n="x" s={16} /></button></div>
    {fields.map((f, i) => <label key={i} className="lab">{f.l}{f.opt && <small> (opcional)</small>}{f.area ? <textarea className="input" placeholder={f.ph} value={v[i]} onChange={e => setV(v.map((x, j) => j === i ? e.target.value : x))} /> : <input className="input" autoFocus={i === 0} placeholder={f.ph} value={v[i]} onChange={e => setV(v.map((x, j) => j === i ? e.target.value : x))} onKeyDown={e => e.key === 'Enter' && v[0].trim() && (onOk(v), closeModal())} />}</label>)}
    {children}<div className="acts3"><button className="btn" onClick={closeModal}>Cancelar</button><button className="btn dark" disabled={!v[0].trim()} onClick={() => { onOk(v); closeModal() }}>{ok}</button></div></div></Overlay>
}
const Info = ({ title, children, ok = 'Cerrar', onOk }: { title: string; children: ReactNode; ok?: string; onOk?: () => void }) => <Overlay><div className="modal mdl" role="dialog" aria-label={title}><div className="hr"><h2>{title}</h2><button className="ib" onClick={closeModal} aria-label="Cerrar"><Icon n="x" s={16} /></button></div>{children}<div className="acts3">{onOk && <button className="btn" onClick={closeModal}>Cancelar</button>}<button className="btn dark" onClick={() => { onOk?.(); closeModal() }}>{ok}</button></div></div></Overlay>

export function ModalHost() {
  const m = useS(s => s.modal); const s = getState()
  if (!m) return null
  switch (m.k) {
    case 'settings': return <SettingsModal section={m.s} />
    case 'search': return <SearchModal tab={m.tab} />
    case 'newProject': return <NewProject />
    case 'rename': return <Form title="Cambiar nombre" fields={[{ l: 'Título', ph: '', v: m.value }]} ok="Guardar" onOk={v => updateConv(m.id, { title: v[0] })} />
    case 'projectEdit': return <ProjectSettings id={m.id} section={m.s ?? 'General'} />
    case 'delete': return <Info title={m.what === 'conv' ? '¿Eliminar conversación?' : '¿Eliminar proyecto?'} ok="Eliminar" onOk={() => m.what === 'conv' ? deleteConv(m.id) : (set(x => ({ projects: x.projects.filter(p => p.id !== m.id) })), go({ n: 'projects' }))}><div style={{ color: 'var(--muted)' }}>Esta acción no se puede deshacer.</div></Info>
    case 'shortcuts': return <Info title="Atajos de teclado">{[['Crear', 'Ctrl+N'], ['Buscar', 'Ctrl+K'], ['Barra lateral', 'Ctrl+B'], ['Panel lateral', 'Ctrl+.'], ['Configuración', 'Ctrl+,'], ['Cambios', 'Ctrl+Mayús+D'], ['Navegador', 'Ctrl+Mayús+B'], ['Archivos', 'Ctrl+Mayús+F'], ['Terminal', 'Ctrl+|'], ['Agregar archivos', 'Ctrl+U'], ['Atrás / Adelante', 'Alt+← / Alt+→']].map(([a, b]) => <div key={a} className="setrow" style={{ minHeight: 34, padding: '4px 0' }}><span className="tx">{a}</span><span style={{ color: 'var(--muted)' }}>{b}</span></div>)}</Info>
    case 'share': return <Info title="Compartir" ok="Copiar enlace" onOk={() => { navigator.clipboard?.writeText('https://claude.ai/share/' + m.id); toast('Enlace copiado') }}><div style={{ color: 'var(--muted)' }}>Cualquiera con el enlace podrá ver una copia de solo lectura.</div><input className="input" readOnly value={'https://claude.ai/share/' + m.id} /></Info>
    case 'editEnv': return <EnvEditor key={m.workspaceId} workspaceId={m.workspaceId} />
    case 'newEnv': return <EnvModal onCreate={m.onCreate} />
    case 'ssh': return <Form title="Agregar conexión SSH" fields={[{ l: 'Host', ph: 'usuario@servidor' }, { l: 'Puerto', ph: '22', v: '22' }]} ok="Conectar" onOk={() => toast('Conexión SSH agregada (simulado)')} />
    case 'connect': return <Info title={m.name}><div style={{ color: 'var(--muted)' }}>Conector simulado.</div></Info>
    case 'upgrade': return <Info title="Planes">{[['Pro', '20 USD/mes', 'Plan actual'], ['Max 5x', '100 USD/mes', 'Más uso y Fable 5.2'], ['Max 20x', '200 USD/mes', 'Uso máximo']].map(([a, b, c]) => <div key={a} className="setrow"><div className="tx">{a}<small>{c}</small></div><span>{b}</span></div>)}</Info>
    case 'feedback': return <Form title="Enviar comentarios" fields={[{ l: '¿Qué salió mal?', ph: '', area: true }]} ok="Enviar" onOk={() => toast('Gracias por tus comentarios')} />
    case 'newSchedule': return <Form title="Nueva tarea programada" fields={[{ l: 'Nombre', ph: 'Resumen diario' }, { l: 'Frecuencia', ph: 'Diaria · 09:00', v: 'Diaria · 09:00' }]} ok="Crear" onOk={v => set(x => ({ scheduled: [...x.scheduled, { id: Math.random().toString(36).slice(2), name: v[0], when: v[1], on: true }] }))} />
    case 'whatsnew': return <Info title="Novedades · 19.28495.1"><ul style={{ paddingLeft: 20, lineHeight: 1.8 }}><li>Fable 5.2 disponible en los planes Max y Ultra.</li><li>Nuevo panel lateral con Cambios, Navegador, Archivos y Terminal.</li><li>Claude Duet con créditos promocionales.</li></ul></Info>
  }
  return null
}
