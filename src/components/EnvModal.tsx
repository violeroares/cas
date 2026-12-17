import { useState, type ReactNode } from 'react'
import { Icon } from '../icons'
import { closeModal, getState, openMenu, setPref, toast } from '../store'
import { pickLocalFolder } from '../environment'

type Tab = 'Local' | 'Nube' | 'SSH' | 'Remote Control'
const TABS: Tab[] = ['Local', 'Nube', 'SSH', 'Remote Control']
const REPOS = ['chris/web-app', 'chris/api-server', 'chris/dotfiles']
const MACHINES = ['Esta computadora', 'Ubuntu', 'CHRIS-PC']

function Card({ title, value, children }: { title: string; value: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <div className="ecard"><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><span>{title}<small>{value}</small></span><Icon n={open ? 'chevD' : 'chevR'} s={14} /></button>{open && <div className="ebody">{children}</div>}</div>
}

export function EnvModal({ onCreate }: { onCreate?: (name: string, where: string) => void }) {
  const [tab, setTab] = useState<Tab>('Local')
  const [name, setName] = useState(''); const [machine, setMachine] = useState(MACHINES[0])
  const [folders, setFolders] = useState<string[]>([]); const [repos, setRepos] = useState<string[]>([])
  const [host, setHost] = useState(''); const [addHost, setAddHost] = useState(false)
  const [vars, setVars] = useState(''); const [net, setNet] = useState('Limitado'); const [domains, setDomains] = useState(''); const [pkgs, setPkgs] = useState(true)
  const [secrets, setSecrets] = useState(''); const [script, setScript] = useState('')
  const count = (t: string) => t.split('\n').filter(l => l.trim()).length
  const addFolder = async () => { const selected = await pickLocalFolder(); if (selected) setFolders(f => f.includes(selected.path) ? f : [...f, selected.path]) }
  const ok = name.trim() && (tab !== 'SSH' || host.trim())
  const create = () => {
    const env = { name: name.trim(), kind: tab, machine, folders, repos, host }
    setPref('envs', [env, ...(getState().prefs.envs ?? []).filter((e: any) => e.name !== env.name)])
    onCreate?.(env.name, tab === 'Nube' ? 'Nube' : tab === 'SSH' ? env.host : machine === MACHINES[0] ? 'Local' : machine)
    toast('Entorno creado (simulado)'); closeModal()
  }
  const nameField = (icon: string) => <label className="lab">Nombre<span className="ename"><i><Icon n={icon} s={15} /></i><input className="input" autoFocus placeholder="Mi app" value={name} onChange={e => setName(e.target.value)} /></span></label>
  const list = (items: string[], set: (v: string[]) => void, empty: ReactNode) => <div className="ebox">{items.length ? items.map(f => <div key={f}><span>{f}</span><button type="button" className="ib" aria-label={'Quitar ' + f} onClick={() => set(items.filter(x => x !== f))}><Icon n="x" s={12} /></button></div>) : empty}</div>
  const varsCard = (none: string) => <Card title="Variables de entorno" value={count(vars) ? count(vars) + ' definidas' : none}><textarea className="input" aria-label="Variables de entorno" placeholder="CLAVE=valor" value={vars} onChange={e => setVars(e.target.value)} /><small>Simulado: no escribas claves reales.</small></Card>
  return <div className="modal mdl envm" role="dialog" aria-label="Nuevo entorno">
    <div className="hr"><h2>Nuevo entorno</h2><button className="ib" onClick={closeModal} aria-label="Cerrar"><Icon n="x" s={16} /></button></div>
    <div className="etabs" role="tablist">{TABS.map(t => <button key={t} role="tab" aria-selected={t === tab} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
    {tab === 'Local' && <>{nameField('laptop')}
      <label className="lab">Ejecutar en<select className="input" value={machine} onChange={e => setMachine(e.target.value)}>{MACHINES.map(m => <option key={m}>{m}</option>)}</select></label>
      <div className="ehd"><b>Carpetas <small>(opcional)</small></b><button type="button" className="btn" onClick={addFolder}><Icon n="plus" s={14} />Agregar</button></div>
      {list(folders, setFolders, <span>Agrega una carpeta o <button type="button" className="link" onClick={() => setFolders(['C:\\Users\\chris\\' + (name.trim() || 'mi-app')])}>crea una</button>.</span>)}
      {varsCard('Ninguna para este entorno')}</>}
    {tab === 'Nube' && <>{nameField('cloud')}
      <div className="ehd"><b>Repositorios</b><button type="button" className="btn" onClick={e => openMenu(e.currentTarget, REPOS.filter(r => !repos.includes(r)).map(r => ({ icon: 'github', label: r, onClick: () => setRepos(x => [...x, r]) })), 240)}><Icon n="plus" s={14} />Agregar</button></div>
      {list(repos, setRepos, <span>Aún no hay repositorios.</span>)}
      <p className="enote">Las nuevas sesiones en este entorno comienzan con estos repositorios. Las tareas programadas usan los suyos.</p>
      <Card title="Acceso a la red" value={net + ' · ' + (count(domains) ? count(domains) + ' dominios' : 'sin dominios') + ' · administradores de paquetes ' + (pkgs ? 'activados' : 'desactivados')}>
        <select className="input" aria-label="Acceso a la red" value={net} onChange={e => setNet(e.target.value)}><option>Ninguno</option><option>Limitado</option><option>Completo</option></select>
        <textarea className="input" aria-label="Dominios permitidos" placeholder="Un dominio por línea" value={domains} onChange={e => setDomains(e.target.value)} />
        <label className="echk"><input type="checkbox" checked={pkgs} onChange={e => setPkgs(e.target.checked)} />Permitir administradores de paquetes</label></Card>
      <Card title="Secretos de red" value={count(secrets) ? String(count(secrets)) : 'Ninguno'}><textarea className="input" aria-label="Secretos de red" placeholder="NOMBRE (simulado, sin valores reales)" value={secrets} onChange={e => setSecrets(e.target.value)} /></Card>
      <Card title="Script de configuración" value={script.trim() ? 'Definido' : 'Sin definir'}><textarea className="input" aria-label="Script de configuración" placeholder="#!/bin/bash" value={script} onChange={e => setScript(e.target.value)} /></Card>
      {varsCard('Ninguna')}</>}
    {tab === 'SSH' && <>{nameField('terminal')}
      <div className="lab">Host{addHost ? <input className="input" autoFocus aria-label="Host" placeholder="usuario@servidor" value={host} onChange={e => setHost(e.target.value)} /> : <div><button type="button" className="btn" onClick={() => setAddHost(true)}><Icon n="plus" s={14} />Agregar conexión SSH…</button></div>}</div>
      <div className="ehd"><b>Carpetas</b><button type="button" className="btn" disabled={!host.trim()} onClick={() => setFolders(f => [...f, '~/proyecto-' + (f.length + 1)])}><Icon n="plus" s={14} />Agregar</button></div>
      {list(folders, setFolders, <span>{host.trim() ? 'Aún no hay carpetas.' : 'Primero elige un host.'}</span>)}
      {varsCard('Ninguna para este entorno')}</>}
    {tab === 'Remote Control' && <>
      <p className="ertx">Ejecuta esto en la carpeta de tu proyecto en la computadora que quieres usar y déjalo en ejecución.</p>
      <div className="ecmd"><code>claude remote-control</code><button type="button" className="ib" aria-label="Copiar comando" onClick={() => { navigator.clipboard?.writeText('claude remote-control'); toast('Comando copiado') }}><Icon n="copy" s={15} /></button></div>
      <p className="enote">O escribe <code>/remote-control</code> en Claude Code en esa computadora. <button type="button" className="eul" onClick={() => toast('Abriría la documentación')}>Más información</button></p></>}
    <div className="acts3">{tab === 'Nube' && <button type="button" className="eclaude" onClick={() => toast('Configuración asistida (simulada)')}><Icon n="chat" s={15} />Configurar con Claude</button>}
      <button className="btn" onClick={closeModal}>Cancelar</button>
      {tab !== 'Remote Control' && <button className="btn dark" disabled={!ok} onClick={create}>{tab === 'Nube' ? 'Agregar entorno' : 'Crear entorno'}</button>}</div>
  </div>
}
