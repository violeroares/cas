import { DefaultModelSetting, ProvidersSettings } from './CatalogSettings'
import { TimelineSettings } from './TimelineSettings'
import { EnvModal } from './EnvModal'
import { EnvEditor } from './EnvEditor'
import { FolderSettings } from './FolderSettings'
import { SavedPermissions } from './SavedPermissions'
import { CloseSession } from './CloseSession'
import { TrustedFolders } from './TrustedFolders'
import './settings-dark.css'
import { NewProject } from './NewProject'
import { useRef, useState, type ReactNode } from 'react'
import { Icon } from '../icons'
import { ProfileAvatar } from './ProfileAvatar'
import { SettingsSearchIndex, SettingsSearchMenu, selectableRows } from './SettingsResults'
import { revealSetting, type SearchGroup, type SearchOption } from '../settings-search'
import { closeModal, createConv, deleteConv, getState, go, openMenu, openModal, renameConversation, set, setPref, toast, updateConv, updateProject, useS } from '../store'
import { Overlay, Toggle } from './ui'
import { ProjectSettings } from '../views/Project'
import type { Theme } from '../types'

export function SearchModal({ tab }: { tab: string }) {
  const convs = useS(s => s.convs); const projects = useS(s => s.projects); const arts = useS(s => s.scheduled)
  const [q, setQ] = useState(''); const [t, setT] = useState(tab); const [sel, setSel] = useState(0)
  const [showArchived, setShowArchived] = useState(false)
  const l = q.toLowerCase(); const TABS = ['Todo', 'Artefactos', 'Sesiones', 'Code', 'Proyectos', 'Programadas']
  const fromC = (c: typeof convs[0]) => ({ icon: c.kind === 'code' ? 'code' : c.kind === 'duet' ? 'chat' : 'chat', label: c.title, hint: c.env, run: () => go({ n: 'conv', id: c.id }, c.kind === 'code' ? 'code' : 'chat') })
  let items: { icon: string; label: string; hint?: string; run: () => void }[] = []
  const cs = convs.filter(c => (showArchived || !c.archived) && c.title.toLowerCase().includes(l)).sort((a, b) => b.updated - a.updated)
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
      {convs.some(c => c.archived) && (t === 'Todo' || t === 'Sesiones' || t === 'Code') && <button className="sr" aria-pressed={showArchived} onClick={() => { setShowArchived(!showArchived); setSel(0) }}><Icon n="archive" s={16} /><span className="t">{showArchived ? 'Ocultar elementos archivados' : 'Mostrar elementos archivados'}</span></button>}
      {actions.length > 0 && <><h4>Acciones</h4>{actions.map((a, k) => { const i = items.slice(0, 9).length + k; return <button key={k} className={'sr' + (i === sel ? ' on' : '')} onMouseEnter={() => setSel(i)} onClick={() => run(i)}><Icon n={a.icon} s={16} /><span className="t">{a.label}</span></button> })}</>}</div>
    <div className="shint"><span>Cerrar<kbd>Esc</kbd></span><span>Cambiar tipo<kbd>←</kbd><kbd>→</kbd></span><span>Filtros<kbd>/</kbd></span><span>Acciones<kbd>Alt</kbd><kbd>↵</kbd></span><span className="r">Redactar<kbd>Tab</kbd></span></div>
  </div></Overlay>
}

const NAV: (string | [string, string])[][] = [[['General', 'cog'], ['Perfil', 'user'], ['Uso', 'gauge']], [['Apariencia', 'palette'], ['Tu CAS', 'bellhop'], ['Capacidades', 'bag'], ['Notificaciones', 'bell'], ['Privacidad', 'shield']], [['Proveedores', 'plugin'], ['Plugins', 'plugin'], ['Code', 'code']], [['Aplicación de escritorio', 'monitor']]] as any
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
    <Row t="Prefijo de rama"><input className="input" style={{ width: 220 }} aria-label="Prefijo de rama" value={p.branchPrefix} onChange={e => setPref('branchPrefix', e.target.value)} /></Row>
    <Row t="Etiquetar sesiones por estado" d="Aumenta un poco tu uso."><Off label="Etiquetar sesiones por estado" /></Row>
    <Row t="Vista de transcripción predeterminada"><div className="cs-seg" role="radiogroup" aria-label="Vista de transcripción predeterminada (todavía no disponible)">{VIEWS.map(v => <button key={v} type="button" role="radio" aria-checked={v === 'Normal'} className={v === 'Normal' ? 'on' : ''} disabled>{v}</button>)}</div></Row>
    <Row t="Tema y fuente de código"><button className="btn" onClick={() => openModal({ k: 'settings', s: 'Apariencia' })}>Abrir Apariencia</button></Row>
    <Row t="Importar desde otro editor"><Soon label="Importar desde otro editor">Abrir</Soon></Row>
    <Row t="Memoria" d="Administra lo que CAS recuerda."><button className="btn" onClick={() => openModal({ k: 'settings', s: 'Tu CAS' })}>Abrir configuración de memoria</button></Row>
    <Row t="Inicios de sesión de Code"><button className="btn" onClick={() => openModal({ k: 'settings', s: 'Perfil' })}>Abrir Perfil</button></Row>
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
    <SavedPermissions />
    <Row t="Permitir sesiones sin carpeta" d="Pueden ejecutar comandos y usar archivos en cualquier parte de esta computadora."><Off label="Permitir sesiones sin carpeta" /></Row>
  </div>
}

// Configuración → Capacidades: reproducción de las cuatro capturas de Claude Desktop. Etapa B: toda la
// pantalla queda visible, pero ningún control tiene servicio en CAS todavía; no guardan preferencias.
const Dis = ({ value, label, dim }: { value: string; label: string; dim?: boolean }) => <button type="button" className="cs-dd" style={dim ? { color: 'var(--muted)' } : undefined} disabled aria-label={label + ': ' + value + ' (todavía no disponible)'}>{value}<Icon n="chevD" s={12} /></button>
const Lnk = ({ children, label, block }: { children: ReactNode; label: string; block?: boolean }) => <button type="button" className={'cs-link' + (block ? ' blk' : '')} disabled aria-label={label + ' (todavía no disponible)'}>{children}</button>

function CapabilitySettings() {
  return <div className="cs">
    <h3>Capacidades</h3>
    <Row t="Gráficos y diagramas en el chat"><Off label="Gráficos y diagramas en el chat" /></Row>
    <Row t="Crear y editar archivos" d="Si está desactivado, CAS igual puede hacerlo en las sesiones."><Off label="Crear y editar archivos" /></Row>
    <Row sub t="Usar internet al crear archivos" d={<>Conectarse a internet implica <Lnk label="Riesgos de seguridad">riesgos de seguridad</Lnk>.</>}><Off label="Usar internet al crear archivos" /></Row>
    <Row sub t="Sitios web permitidos" d="Solo sitios de descarga estándar"><Soon label="Administrar sitios web permitidos">Administrar</Soon></Row>
    <Row t="Credenciales" d="Guarda las credenciales que necesita cada sitio. Anthropic las almacena de forma segura y solo las agrega a las solicitudes que tus plugins tienen permitido hacer a ese sitio en nombre de CAS."><Soon label="Administrar credenciales">Administrar</Soon></Row>
    <Row t="Sistemas de diseño"><Soon label="Administrar sistemas de diseño">Administrar</Soon></Row>
    <h3 className="sec2">Sandboxes en la nube</h3>
    <Row t={<>Permitir claves de API e inicios de sesión de cualquier organización<Badge>No recomendado</Badge></>} d="Un código malicioso podría enviar datos a la cuenta de otra persona."><Off label="Permitir claves de API e inicios de sesión de cualquier organización" /></Row>
    <h3 className="sec2">Voz</h3>
    <Row t="Micrófono"><Dis value="Igual que el sistema" label="Micrófono" /></Row>
    <Row t="Altavoces"><Dis value="Igual que el sistema" label="Altavoces" /></Row>
    <Row t="Idioma hablado"><Dis value="Español" label="Idioma hablado" /></Row>
    <Row t="Idioma de dictado"><Dis value="Automático" label="Idioma de dictado" /></Row>
    <Row t={<>Mantén presionado para grabar<Hint /></>}><Off label="Mantén presionado para grabar" /></Row>
    <Row t="Estilo"><Dis value="Seleccionar" label="Estilo" dim /></Row>
    <Row t="Velocidad"><Dis value="Normal" label="Velocidad" /></Row>
    <h3 className="sec2">Uso de la computadora<Hint /></h3>
    <Row t="Habilitar uso de computadora" d={<>CAS puede ver y controlar las apps que permitas. <Lnk label="Más información">Más información</Lnk></>}><Off label="Habilitar uso de computadora" /></Row>
    <Row sub t="Mostrar aplicaciones cuando CAS termine"><Off label="Mostrar aplicaciones cuando CAS termine" /></Row>
    <Row sub t="Cómo usa CAS las aplicaciones que permites" d="CAS puede seguir viendo las apps mientras tu computadora está bloqueada."><div className="cs-seg" role="radiogroup" aria-label="Cómo usa CAS las aplicaciones que permites (todavía no disponible)">{['Segundo plano', 'Control total'].map(v => <button key={v} type="button" role="radio" aria-checked={v === 'Segundo plano'} className={v === 'Segundo plano' ? 'on' : ''} disabled>{v}</button>)}</div></Row>
    <Row sub t="Apps denegadas" d="CAS aún podría afectarlas a través de las aplicaciones que permitas."><Sel value="Agregar aplicación" label="Apps denegadas" /></Row>
    <h3 className="sec2">Dónde trabaja CAS</h3>
    <Row t="Navegador preferido"><Sel value="Navegador integrado" label="Navegador preferido" /></Row>
    <h3 className="sec2">Avanzado</h3>
    <Row t="Conectores en chats nuevos"><Dis value="Solo cuando un chat los necesite" label="Conectores en chats nuevos" /></Row>
    <Row t="Sugerir conectores cuando sean útiles"><Off label="Sugerir conectores cuando sean útiles" /></Row>
    <Row t={<>Cambiar de modelo cuando se marque un mensaje<Hint /></>} d="Si está desactivado, la sesión se pausa."><Off label="Cambiar de modelo cuando se marque un mensaje" /></Row>
    <Row t="Cambiar de modelo en Code en esta computadora" d="Cuando se marca un mensaje, CAS cambia de modelo sin preguntar. Si está desactivado, CAS pregunta primero o se detiene si no puede preguntar."><Off label="Cambiar de modelo en Code en esta computadora" /></Row>
    <div className="setrow" style={{ marginTop: 28 }}><div className="tx">Claude Science<Badge>Beta</Badge><small>Un banco de trabajo de IA para la investigación científica y el análisis de datos complejos.</small></div><Soon label="Activar Claude Science">Activar</Soon></div>
    <h3 className="sec2">Proyectos</h3>
    <Row t="Modelo predeterminado del coordinador"><Sel value="Seleccionar modelo" label="Modelo predeterminado del coordinador" /></Row>
    <Row t="Modelo predeterminado para hilos"><Sel value="Seleccionar modelo" label="Modelo predeterminado para hilos" /></Row>
    <Lnk block label="Restablecer los hilos activos al modelo predeterminado">Restablecer los hilos activos al modelo predeterminado</Lnk><Hint />
    <h3 className="sec2">Permisos de sitios</h3>
    <p className="cs-desc">Se aplican a Claude in Chrome y al navegador integrado. No se aplica al navegador en la nube.</p>
    <Row t="Predeterminado para todos los sitios"><button type="button" className="cs-sel wide" disabled aria-label="Predeterminado para todos los sitios: Seleccionar política predeterminada (todavía no disponible)" style={{ color: 'var(--muted)' }}>Seleccionar política predeterminada<Icon n="chevD" s={12} /></button></Row>
    <div className="cs-note"><Icon n="info" s={18} />CAS no puede acceder a algunos sitios, aunque los permitas. Tu configuración no puede cambiar esto.</div>
    <h3 className="sec2">CAS en otras aplicaciones</h3>
    <Row t="Claude in Chrome"><Off label="Claude in Chrome" /></Row>
  </div>
}

export function SettingsModal({ section }: { section: string }) {
  const p = useS(s => s.prefs); const theme = useS(s => s.theme); const def = useS(s => s.defaults); const plugins = useS(s => s.plugins); const [q, setQ] = useState(''); const [groups, setGroups] = useState<SearchGroup[]>([]); const [act, setAct] = useState(0); const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set()); const [menu, setMenu] = useState(true); const field = useRef<HTMLLabelElement>(null)
  const T = ({ k, t, d }: { k: string; t: ReactNode; d?: ReactNode }) => <Row t={t} d={d}><Toggle on={!!p[k]} onChange={v => setPref(k, v)} /></Row>
  const body: Record<string, ReactNode> = {
    Perfil: <><h3>Perfil</h3>
      <Row t="Foto de perfil"><ProfileAvatar large editable /></Row>
      <Row t="Nombre completo"><input className="input" style={{ width: 260 }} aria-label="Nombre completo" maxLength={120} value={p.fullName} onChange={e => setPref('fullName', e.target.value)} /></Row>
      <Row t="¿Cómo quieres que CAS te llame?"><input className="input" style={{ width: 260 }} aria-label="Nombre preferido" maxLength={60} value={p.callMe} onChange={e => setPref('callMe', e.target.value)} /></Row>
      <T k="greet" t="Saludarte por tu nombre en esta aplicación" />
      </>,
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
      <Row t="Ancho de la conversación"><Dd value={p.width} opts={['Estrecho', 'Mediano', 'Ancho']} on={v => setPref('width', v)} /></Row>
      <Row t="Zoom"><Dd value={p.zoom} opts={['90%', '100%', '110%', '125%']} on={v => { setPref('zoom', v); (window as any).desktop?.setZoom(parseInt(v) / 100) }} /></Row>
      <h3 className="sec2">Accesibilidad</h3>
      <Row t="Movimiento"><Dd value={p.motion} opts={['Sistema', 'Reducido', 'Completo']} on={v => setPref('motion', v)} /></Row><Row t="Contraste"><Dd value={p.contrast} opts={['Sistema', 'Normal', 'Alto']} on={v => setPref('contrast', v)} /></Row>
      <Row t="Mensajes emergentes"><Dd value={p.toasts} opts={['Cerrar automáticamente', 'Mantener abiertos']} on={v => setPref('toasts', v)} /></Row>
      <T k="virtual" t="Conversaciones dinámicas (virtualización)" d="Los lectores de pantalla no pueden acceder a los mensajes que no están cargados. Para acceder al esquema completo de cualquier conversación, presiona Ctrl K y escribe “Esquema de la conversación”." />
      <T k="scrollSend" t="Desplazarse al final al enviar" d="Desactiva esta opción para quedarte en la parte que estás leyendo." /><T k="hotkeys" t="Atajos de una sola tecla" d="Empieza a escribir en cualquier lugar para redactar un mensaje y presiona / para buscar en una lista." /></>,
    'Tu CAS': <><h3>Tu CAS</h3><Row t="Instrucciones personales" d="Preferencias para tus chats"><span /></Row><textarea className="input" placeholder="Ej.: responde de forma concisa y con ejemplos…" value={p.instr} onChange={e => setPref('instr', e.target.value)} /><T k="memory" t="Memoria" d="Recordar detalles de tus chats" /><Row t="Borrar memoria"><button className="btn danger" onClick={() => toast('Memoria borrada')}>Borrar</button></Row></>,
    Capacidades: <CapabilitySettings />,
    Proveedores: <ProvidersSettings />,
    General: <><h3>General</h3><DefaultModelSetting /><TimelineSettings /></>,
    Notificaciones: <><h3>Notificaciones</h3><T k="notif" t="Notificaciones de escritorio" d="Avisar cuando una respuesta termine" /><T k="sound" t="Sonidos" /><Row t="Probar notificación"><button className="btn" onClick={() => (window as any).desktop?.notify('CAS', 'Notificación de prueba')}>Enviar prueba</button></Row></>,
    Privacidad: <><h3>Privacidad</h3><T k="trainData" t="Ayudar a mejorar Chris Agent Studio" d="Permitir el uso de tus chats para entrenamiento" /><T k="location" t="Metadatos de ubicación" /><Row t="Exportar datos"><button className="btn" onClick={() => toast('Exportación solicitada')}>Exportar</button></Row><Row t="Eliminar todos los chats"><button className="btn danger" onClick={() => { set(s => ({ convs: s.convs.filter(c => c.kind !== 'chat') })); toast('Chats eliminados') }}>Eliminar</button></Row></>,
    Plugins: <><h3>Plugins</h3>{plugins.map(x => <Row key={x.id} t={x.name} d={x.desc}><Toggle on={x.on} onChange={v => set(s => ({ plugins: s.plugins.map(y => y.id === x.id ? { ...y, on: v } : y) }))} /></Row>)}</>,
    Code: <CodeSettings />,
    'Aplicación de escritorio': <><h3>Aplicación de escritorio</h3><T k="startup" t="Iniciar con el sistema" /><T k="tray" t="Mantener CAS en ejecución en la bandeja del sistema" /><T k="quick" t="Entrada rápida" d="Atajo: Ctrl+Alt+Espacio" /><T k="autoUpdate" t="Actualizaciones automáticas" /><Row t="Versión" d="19.28495.1"><button className="btn" onClick={() => toast('Estás al día')}>Buscar actualizaciones</button></Row><TrustedFolders /></>,
  }
  const cur = section === 'Modelos' ? 'Proveedores' : section === 'desktop' ? 'Aplicación de escritorio' : section
  // Searching keeps the navigation and the section as they are: the results are a menu under the field, built from the real content of every section.
  const searching = q.trim() !== ''
  const names = NAV.flat().map(item => item as unknown as string[]).map(item => item[0])
  const icons = Object.fromEntries(NAV.flat().map(item => item as unknown as string[]).map(item => [item[0], item[1]]))
  const open = (n: string) => { setQ(''); openModal({ k: 'settings', s: n }) }
  const pick = (section: string, option?: SearchOption) => {
    open(section)
    // The section is shown first; then the chosen setting is scrolled to and marked for a moment.
    setTimeout(() => { if (!revealSetting(document, option)) setTimeout(() => revealSetting(document, option), 250) }, 80)
  }
  const rows = selectableRows(groups, expanded)
  const key = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!searching) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMenu(true); if (rows.length) setAct(a => (a + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length) }
    else if (e.key === 'Enter') { e.preventDefault(); const row = rows[Math.min(act, rows.length - 1)]; if (row) pick(row.section, row.kind === 'option' ? row.option : undefined) }
    else if (e.key === 'Escape') { e.preventDefault(); e.nativeEvent.stopImmediatePropagation(); setQ('') }
  }
  return <Overlay><div className="modal setm" role="dialog" aria-label="Configuración">
    <div className="hd"><span>Configuración</span><button className="ib" aria-label="Cerrar" onClick={closeModal}><Icon n="x" s={16} /></button></div>
    <div className="bd"><nav className="snav" aria-label="Secciones"><label className="srch" ref={field}><Icon n="search" s={15} /><input placeholder="Buscar" autoFocus value={q} onChange={e => { setQ(e.target.value); setMenu(true); setAct(0); setExpanded(new Set()) }} onKeyDown={key} onFocus={() => setMenu(true)} onBlur={() => setMenu(false)} /></label>
      {NAV.map((g, i) => <div key={i}>{i > 0 && <hr />}{g.map(([n, ic]) => <button key={n as string} className={'row' + (n === cur ? ' on' : '')} onClick={() => open(n as string)}><Icon n={ic as string} s={16} /><span>{n}</span></button>)}</div>)}
      </nav>
      <div className="scont">{body[cur]}</div></div>{searching && <SettingsSearchIndex query={q} sections={names.map(name => ({ name, content: body[name === 'Modelos' ? 'Proveedores' : name] }))} onGroups={next => setGroups(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next)} />}{searching && menu && <SettingsSearchMenu anchor={field.current} query={q} groups={groups} expanded={expanded} active={act} icons={icons} onActive={setAct} onPick={pick} onExpand={section => setExpanded(prev => new Set(prev).add(section))} />}</div></Overlay>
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
    case 'rename': return <Form title="Cambiar nombre" fields={[{ l: 'Título', ph: '', v: m.value }]} ok="Guardar" onOk={v => void renameConversation(m.id, v[0])} />
    case 'projectEdit': return <ProjectSettings key={m.id} id={m.id} section={m.s ?? 'General'} />
    case 'closeSession': return <CloseSession key={m.id + m.how} id={m.id} how={m.how} />
    case 'delete': if (m.what === 'conv' && s.convs.find(c => c.id === m.id)?.kind === 'code') return <CloseSession key={m.id} id={m.id} how="delete" />
      return <Info title={m.what === 'conv' ? '¿Eliminar conversación?' : '¿Eliminar proyecto?'} ok="Eliminar" onOk={() => m.what === 'conv' ? deleteConv(m.id) : (set(x => ({ projects: x.projects.filter(p => p.id !== m.id) })), go({ n: 'projects' }))}><div style={{ color: 'var(--muted)' }}>Esta acción no se puede deshacer.</div></Info>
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
