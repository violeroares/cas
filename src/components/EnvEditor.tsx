import { useState } from 'react'
import { closeModal, getState, set, setPref, toast } from '../store'
import { Overlay } from './ui'
import { EnvCard, FolderSection, MemoryView, NameField, RunInSelect, SubHeader, THIS_COMPUTER, VarsView, folderFields, rowsFrom, savedEnvs, varsSub, type FolderRow, type SavedEnv } from './EnvParts'

// Modal "Editar entorno" (referencia: Claude Desktop). Comparte carpetas, «Ejecutar en», Memoria y Variables con Nuevo entorno.
// Lo real: el nombre, la computadora y las carpetas se guardan en los entornos de CAS (prefs.envs), igual que "Nuevo entorno".

export { toggleEnvPin } from './EnvParts'
type View = 'main' | 'memory' | 'vars'
const envNames = () => savedEnvs().map(e => e.name)

export function EnvEditor({ name, onRename, onDelete }: { name: string; onRename?: (from: string, to: string) => void; onDelete?: (name: string, remaining: string[]) => void }) {
  const saved = savedEnvs().find(e => e.name === name)
  const [envName, setEnvName] = useState(name)
  const [machine, setMachine] = useState(saved?.machine || THIS_COMPUTER)
  const [rows, setRows] = useState<FolderRow[]>(() => rowsFrom(saved))
  const [vars, setVars] = useState('')
  const [view, setView] = useState<View>('main')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const trimmed = envName.trim()
  const duplicate = trimmed !== name && (trimmed === 'Sin proyecto' || envNames().includes(trimmed))

  const save = () => {
    if (!trimmed || trimmed.length > 200 || duplicate || !saved) return
    const env: SavedEnv = { ...(saved ?? { kind: 'Local', repos: [], host: '' }), name: trimmed, machine, ...folderFields(rows) }
    const list = savedEnvs()
    setPref('envs', list.some(e => e.name === name) ? list.map(e => e.name === name ? env : e) : [env, ...list])
    if (trimmed !== name) {
      const pins: string[] = getState().prefs.envPins ?? []
      if (pins.includes(name)) setPref('envPins', pins.map(x => x === name ? trimmed : x))
      set(s => ({ defaults: s.defaults.env === name ? { ...s.defaults, env: trimmed } : s.defaults,
        convs: s.convs.map(c => c.kind === 'code' && c.env === name && !c.folderId ? { ...c, env: trimmed } : c) }))
      onRename?.(name, trimmed)
    }
    toast('Entorno guardado')
    closeModal()
  }
  const remove = () => {
    setPref('envs', savedEnvs().filter(e => e.name !== name))
    setPref('envPins', (getState().prefs.envPins ?? []).filter((x: string) => x !== name))
    set(s => ({ defaults: s.defaults.env === name && !s.defaults.folderId ? { ...s.defaults, env: 'Sin proyecto', folder: undefined, folderId: undefined } : s.defaults,
      convs: s.convs.map(c => c.kind === 'code' && c.env === name && !c.folderId ? { ...c, env: 'Sin proyecto' } : c) }))
    onDelete?.(name, envNames())
    toast('Entorno eliminado')
    closeModal()
  }

  // Escape cierra primero lo que está encima: menú, confirmación o subvista. Los paneles flotantes se cierran solos.
  const onClose = () => {
    if (getState().menu) return
    if (confirmDelete) { setConfirmDelete(false); return }
    if (view !== 'main') { setView('main'); return }
    closeModal()
  }
  const back = () => setView('main')

  return <Overlay onClose={onClose}>
    {view === 'memory' && <MemoryView onBack={back} onClose={closeModal} />}
    {view === 'vars' && <VarsView target={trimmed || name} value={vars} onChange={setVars} onBack={back} onClose={closeModal} />}
    {view === 'main' && <div className="modal mdl env-edit" role="dialog" aria-label="Editar entorno">
      <SubHeader title="Editar entorno" onClose={closeModal} />
      <NameField icon={machine === THIS_COMPUTER ? 'laptop' : 'desktop'} value={envName} onChange={setEnvName} invalid={!trimmed || trimmed.length > 200 || duplicate}
        error={duplicate ? 'Ya existe un entorno con ese nombre.' : undefined} onEnter={save} />
      <RunInSelect value={machine} onChange={setMachine} />
      <FolderSection rows={rows} setRows={setRows} empty="Agrega una carpeta para volver a usarla en las sesiones de este entorno." />
      <EnvCard title="Memoria" sub="Prototipo · sin notas" onClick={() => setView('memory')} />
      <EnvCard title="Variables de entorno" sub={varsSub(vars, 'Ninguna para este entorno')} onClick={() => setView('vars')} />
      {confirmDelete
        ? <div className="ee-foot ee-confirm" role="alertdialog" aria-label="Eliminar entorno"><span className="ee-ctext">¿Eliminar «{name}»? Las carpetas siguen confiadas en CAS.</span>
          <button className="btn" autoFocus onClick={() => setConfirmDelete(false)}>Cancelar</button><button className="btn ee-delc" onClick={remove}>Eliminar</button></div>
        : <div className="ee-foot"><button type="button" className="ee-del" disabled={!saved} title={saved ? undefined : 'Los entornos de ejemplo del prototipo no se pueden eliminar.'} onClick={() => setConfirmDelete(true)}>Eliminar entorno</button>
          <span className="sp" /><button className="btn" onClick={closeModal}>Cancelar</button><button className="btn dark" disabled={!saved || !trimmed || trimmed.length > 200 || duplicate} onClick={save}>Guardar</button></div>}
    </div>}
  </Overlay>
}
