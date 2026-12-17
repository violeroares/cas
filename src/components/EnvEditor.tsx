import { useState } from 'react'
import { closeModal, getState, set, toast } from '../store'
import { workspaceOperation } from '../environment'
import { Overlay } from './ui'
import { EnvCard, FolderSection, MemoryView, NameField, RunInSelect, SubHeader, THIS_COMPUTER, VarsView, folderFields, rowsFrom, savedEnvs, varsSub, type FolderRow } from './EnvParts'

// Modal "Editar entorno" (referencia: Claude Desktop). Comparte carpetas, «Ejecutar en», Memoria y Variables con Nuevo entorno.
// Los cambios se guardan en el registro de entornos de Main, igual que Nuevo entorno.

export { toggleEnvPin } from './EnvParts'
type View = 'main' | 'memory' | 'vars'
const envNames = () => savedEnvs().map(e => e.name)

export function EnvEditor({ workspaceId }: { workspaceId: string }) {
  const saved = savedEnvs().find(e => e.id === workspaceId)
  const name = saved?.name ?? ''
  const [envName, setEnvName] = useState(name)
  const [machine, setMachine] = useState(saved?.machine || THIS_COMPUTER)
  const [rows, setRows] = useState<FolderRow[]>(() => rowsFrom(saved))
  const [vars, setVars] = useState('')
  const [view, setView] = useState<View>('main')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)

  const trimmed = envName.trim()
  const duplicate = trimmed !== name && (trimmed === 'Sin proyecto' || envNames().includes(trimmed))

  const save = async () => {
    if (!trimmed || trimmed.length > 200 || duplicate || !saved || saving) return
    setSaving(true)
    const result = await workspaceOperation({ action: 'update-workspace', workspaceId, draft: { name: trimmed, folders: folderFields(rows), ...(machine === THIS_COMPUTER ? { machine: THIS_COMPUTER } : {}) } })
    setSaving(false)
    if (!result) return
    if (trimmed !== name) {
      set(s => ({ convs: s.convs.map(c => c.workspaceId === workspaceId ? { ...c, env: trimmed } : c) }))
    }
    toast('Entorno guardado')
    closeModal()
  }
  const remove = async () => {
    if (saving) return
    setSaving(true)
    const result = await workspaceOperation({ action: 'delete-workspace', workspaceId })
    setSaving(false)
    if (!result) return
    set(s => ({ convs: s.convs.map(c => c.workspaceId === workspaceId ? { ...c, workspaceId: undefined, env: 'Sin proyecto' } : c) }))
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
          <button className="btn" autoFocus onClick={() => setConfirmDelete(false)}>Cancelar</button><button className="btn ee-delc" disabled={saving} onClick={remove}>Eliminar</button></div>
        : <div className="ee-foot"><button type="button" className="ee-del" disabled={!saved} title={saved ? undefined : 'Los entornos de ejemplo del prototipo no se pueden eliminar.'} onClick={() => setConfirmDelete(true)}>Eliminar entorno</button>
          <span className="sp" /><button className="btn" onClick={closeModal}>Cancelar</button><button className="btn dark" disabled={!saved || !trimmed || trimmed.length > 200 || duplicate || saving} onClick={save}>Guardar</button></div>}
    </div>}
  </Overlay>
}
