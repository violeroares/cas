import { useRef, useState, type ReactNode } from 'react'
import { Icon } from '../icons'
import { closeModal, getState, openMenu, toast } from '../store'
import { workspaceOperation } from '../environment'
import { Overlay } from './ui'
import { EnvCard, FolderSection, MemoryView, NameField, ProtoNote, RunInSelect, SubHeader, THIS_COMPUTER, VarsView, folderFields, savedEnvs, varsSub, type FolderRow } from './EnvParts'

// Modal "Nuevo entorno" (referencia: Claude Desktop). Local comparte con Editar entorno las carpetas (selector nativo y
// confianza de E3.2), «Ejecutar en», Memoria y Variables. Nube, SSH y Remote Control siguen siendo prototipo.

type Tab = 'Local' | 'Nube' | 'SSH' | 'Remote Control'
type View = 'main' | 'memory' | 'vars' | 'net' | 'secrets' | 'script'
const TABS: Tab[] = ['Local', 'Nube', 'SSH', 'Remote Control']
const NET = [
  { label: 'Ninguno', sub: 'Las sesiones no pueden acceder a internet.' },
  { label: 'Limitado', sub: 'Las sesiones solo pueden acceder a lo que permitas a continuación.' },
  { label: 'Completo', sub: 'Las sesiones pueden acceder a cualquier dominio.' },
]
const SCRIPT_PLACEHOLDER = '#!/bin/bash\nif [ -d mi-repo ]; then\n  (cd mi-repo && npm install)\nfi'

export function EnvModal({ onCreate }: { onCreate?: (id: string) => void }) {
  const [tab, setTab] = useState<Tab>('Local')
  const [view, setView] = useState<View>('main')
  const [name, setName] = useState(''); const [machine, setMachine] = useState(THIS_COMPUTER)
  const [rows, setRows] = useState<FolderRow[]>([])
  const [folders, setFolders] = useState<string[]>([]); const [repos, setRepos] = useState<string[]>([])
  const [host, setHost] = useState(''); const [addHost, setAddHost] = useState(false)
  const [vars, setVars] = useState(''); const [net, setNet] = useState('Limitado'); const [domains, setDomains] = useState(''); const [pkgs, setPkgs] = useState(true)
  const [secrets, setSecrets] = useState(''); const [script, setScript] = useState('')
  const netButton = useRef<HTMLButtonElement>(null)
  const [saving, setSaving] = useState(false)
  const count = (t: string) => t.split('\n').filter(l => l.trim()).length
  const duplicate = name.trim() === 'Sin proyecto' || savedEnvs().some(e => e.name === name.trim())
  const ok = !!name.trim() && name.trim().length <= 200 && !duplicate && tab === 'Local' && machine === THIS_COMPUTER
  const create = async () => {
    if (!ok || saving) return
    setSaving(true)
    const result = await workspaceOperation({ action: 'create-workspace', draft: { name: name.trim(), folders: folderFields(rows) } })
    setSaving(false)
    if (!result?.workspaceId) return
    onCreate?.(result.workspaceId)
    toast('Entorno creado'); closeModal()
  }

  // Escape cierra primero el menú o la subvista. Los paneles flotantes se cierran solos.
  const onClose = () => {
    if (getState().menu) return
    if (view !== 'main') { setView('main'); return }
    closeModal()
  }
  const back = () => setView('main')
  const target = name.trim() || 'este entorno'
  const nameField = (icon: string) => <NameField icon={icon} autoFocus value={name} onChange={setName} onEnter={create} invalid={duplicate || name.trim().length > 200} error={duplicate ? 'Ya existe un entorno con ese nombre.' : undefined} />
  const list = (items: string[], set: (v: string[]) => void, empty: ReactNode) => <div className="ebox">{items.length ? items.map(f => <div key={f}><span>{f}</span><button type="button" className="ib" aria-label={'Quitar ' + f} onClick={() => set(items.filter(x => x !== f))}><Icon n="x" s={12} /></button></div>) : empty}</div>
  const varsCard = (none: string) => <EnvCard title="Variables de entorno" sub={varsSub(vars, none)} onClick={() => setView('vars')} />
  const sub = (title: string, children: ReactNode) => <div className="modal mdl env-edit" role="dialog" aria-label={title}>
    <SubHeader title={title} onBack={back} onClose={closeModal} />{children}
    <div className="ee-foot"><span className="sp" /><button className="btn dark" onClick={back}>Listo</button></div></div>
  const netMenu = () => { const el = netButton.current; if (el) openMenu(el, NET.map(n => ({ label: n.label, sub: n.sub, checked: n.label === net, onClick: () => setNet(n.label) })), el.offsetWidth) }

  return <Overlay onClose={onClose}>
    {view === 'memory' && <MemoryView onBack={back} onClose={closeModal} />}
    {view === 'vars' && <VarsView target={target} value={vars} onChange={setVars} onBack={back} onClose={closeModal} />}
    {view === 'net' && sub('Acceso a la red', <>
      <button ref={netButton} type="button" className="ee-select" aria-haspopup="menu" aria-label={'Acceso a la red: ' + net} onClick={netMenu}><span>{net}</span><Icon n="chevD" s={14} /></button>
      {net === 'Limitado' && <div className="ee-box"><b>Dominios permitidos</b>
        <textarea className="input ee-code" spellCheck={false} aria-label="Dominios permitidos" placeholder={'ejemplo.com\napi.ejemplo.com'} value={domains} onChange={e => setDomains(e.target.value)} />
        <p className="ee-help">Un dominio por línea. Usa *.ejemplo.com para incluir subdominios.</p>
        <label className="ee-wt"><input type="checkbox" checked={pkgs} onChange={e => setPkgs(e.target.checked)} /><span className={'cbx' + (pkgs ? ' on' : '')} aria-hidden>{pkgs && <Icon n="check" s={13} />}</span>Permitir administradores de paquetes</label></div>}
      <ProtoNote>Prototipo: CAS todavía no crea entornos en la nube ni aplica estas reglas.</ProtoNote></>)}
    {view === 'secrets' && sub('Secretos de red', <>
      <textarea className="input ee-code" autoFocus spellCheck={false} aria-label="Secretos de red" placeholder="NOMBRE_DEL_SECRETO" value={secrets} onChange={e => setSecrets(e.target.value)} />
      <p className="ee-help">Un nombre por línea.</p>
      <ProtoNote>Prototipo: CAS todavía no guarda secretos. No escribas valores reales.</ProtoNote></>)}
    {view === 'script' && sub('Script de configuración', <>
      <textarea className="input ee-code" autoFocus spellCheck={false} aria-label="Script de configuración" placeholder={SCRIPT_PLACEHOLDER} value={script} onChange={e => setScript(e.target.value)} />
      <p className="ee-help">Se ejecutaría al iniciar una nueva sesión, desde la carpeta que contiene tus repositorios. Cualquier persona que use este entorno podría verlo, así que no agregues secretos.</p>
      <ProtoNote>Prototipo: CAS todavía no ejecuta scripts de configuración.</ProtoNote></>)}
    {view === 'main' && <div className="modal mdl envm env-edit env-new" role="dialog" aria-label="Nuevo entorno">
      <SubHeader title="Nuevo entorno" onClose={closeModal} />
      <div className="etabs" role="tablist">{TABS.map(t => <button key={t} role="tab" aria-selected={t === tab} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'Local' && <>{nameField('laptop')}
        <RunInSelect value={machine} onChange={setMachine} />
        <FolderSection rows={rows} setRows={setRows} empty="Agrega una carpeta para volver a usarla en las sesiones de este entorno." />
        {rows.length > 0 && <EnvCard title="Memoria" sub="Prototipo · sin notas" onClick={() => setView('memory')} />}
        {varsCard('Ninguna para este entorno')}</>}
      {tab === 'Nube' && <>{nameField('cloud')}
        <div className="ehd"><b>Repositorios</b><button type="button" className="btn" disabled title="GitHub todavía no está disponible"><Icon n="plus" s={14} />Agregar</button></div>
        {list(repos, setRepos, <span>Aún no hay repositorios.</span>)}
        <p className="enote">Las nuevas sesiones en este entorno comienzan con estos repositorios. Las tareas programadas usan los suyos.</p>
        <EnvCard title="Acceso a la red" sub={net + ' · ' + (count(domains) ? count(domains) + ' dominios' : 'sin dominios') + ' · administradores de paquetes ' + (pkgs ? 'activados' : 'desactivados')} onClick={() => setView('net')} />
        <EnvCard title="Secretos de red" sub={count(secrets) ? String(count(secrets)) : 'Ninguno'} onClick={() => setView('secrets')} />
        <EnvCard title="Script de configuración" sub={script.trim() ? 'Definido' : 'Sin definir'} onClick={() => setView('script')} />
        {varsCard('Ninguna')}</>}
      {tab === 'SSH' && <>{nameField('terminal')}
        <div className="lab">Host{addHost ? <input className="input" autoFocus aria-label="Host" placeholder="usuario@servidor" value={host} onChange={e => setHost(e.target.value)} /> : <div><button type="button" className="btn" onClick={() => setAddHost(true)}><Icon n="plus" s={14} />Agregar conexión SSH…</button></div>}</div>
        <div className="ehd"><b>Carpetas</b><button type="button" className="btn" disabled title="SSH todavía no está disponible"><Icon n="plus" s={14} />Agregar</button></div>
        {list(folders, setFolders, <span>{host.trim() ? 'Aún no hay carpetas.' : 'Primero elige un host.'}</span>)}
        {varsCard('Ninguna para este entorno')}</>}
      {tab === 'Remote Control' && <>
        <p className="ertx">Ejecuta esto en la carpeta de tu proyecto en la computadora que quieres usar y déjalo en ejecución.</p>
        <div className="ecmd"><code>claude remote-control</code><button type="button" className="ib" aria-label="Copiar comando" disabled><Icon n="copy" s={15} /></button></div>
        <p className="enote">Remote Control todavía no está disponible en CAS. <button type="button" className="eul" disabled>Más información</button></p></>}
      <div className="acts3">{tab === 'Nube' && <button type="button" className="eclaude" disabled><Icon n="chat" s={15} />Configurar con Claude</button>}
        <button className="btn" onClick={closeModal}>Cancelar</button>
        {tab !== 'Remote Control' && <button className="btn dark" disabled={!ok || saving} onClick={create}>{tab === 'Nube' ? 'Agregar entorno' : 'Crear entorno'}</button>}</div>
    </div>}
  </Overlay>
}
