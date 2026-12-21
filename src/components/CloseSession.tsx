import { useEffect, useState } from 'react'
import { Icon } from '../icons'
import { finishClose, previewClose, retainedText } from '../session-close'
import { closeModal, getState, toast } from '../store'
import type { CloseAction, ClosePreview, PendingFile } from '../worktree-contract'
import { Overlay } from './ui'
import './close-session.css'

const STATUS: Record<PendingFile['status'], string> = { new: 'Nuevo', modified: 'Modificado', deleted: 'Eliminado' }

/** «¿Eliminar sesión?» and «¿Archivar sesión con cambios sin confirmar?», following Claude Desktop. */
export function CloseSession({ id, how }: { id: string; how: CloseAction }) {
  const [preview, setPreview] = useState<ClosePreview>()
  const [working, setWorking] = useState(false)
  const title = getState().convs.find(c => c.id === id)?.title ?? ''
  useEffect(() => {
    let current = true
    void previewClose(id).then(value => { if (!current) return; if ('error' in value) { toast(value.error); closeModal() } else setPreview(value) })
    return () => { current = false }
  }, [id])
  if (!preview) return null
  const changes = preview.blocked || (preview.folder && how === 'archive') ? 0 : preview.total
  const heading = how === 'delete' ? changes ? preview.folder ? '¿Eliminar sesión con archivos propios?' : '¿Eliminar sesión con cambios sin confirmar?' : '¿Eliminar sesión?' : changes ? '¿Archivar sesión con cambios sin confirmar?' : '¿Archivar sesión?'
  const action = how === 'delete' ? changes ? 'Eliminar de todas formas' : 'Eliminar' : changes ? 'Archivar de todas formas' : 'Archivar'
  const confirm = async () => {
    setWorking(true)
    const newer = await finishClose(id, how, changes ? preview.fingerprint : undefined)
    // The files changed since they were listed: show them again and ask again.
    if (newer) { setPreview(newer); setWorking(false) } else closeModal()
  }
  return <Overlay><div className="modal mdl close-session" role="alertdialog" aria-label={heading}>
    <div className="hr"><h2>{heading}</h2></div>
    <p>{how === 'delete' ? `“${title}” se quitará de esta computadora, junto con su historial.` : `“${title}”`}</p>
    {preview.blocked && <p>{retainedText(preview.blocked)}</p>}
    {changes > 0 && <><p>{preview.folder ? `La carpeta de trabajo de esta sesión tiene ${changes} ${changes === 1 ? 'archivo, que se enviará' : 'archivos, que se enviarán'} a la Papelera de reciclaje.` : `El worktree de esta sesión tiene ${changes} ${changes === 1 ? 'cambio sin confirmar que se descartará' : 'cambios sin confirmar que se descartarán'}.`}</p>
      <ul className="cl-files">{preview.files.map(file => <li key={file.path}><Icon n="file" s={15} /><span title={file.path}>{file.path}</span><small>{STATUS[file.status]}</small></li>)}
        {changes > preview.files.length && <li><small>y {changes - preview.files.length} más</small></li>}</ul></>}
    <div className="acts3"><button className="btn" autoFocus disabled={working} onClick={closeModal}>Cancelar</button>
      <button className={'btn cl-danger' + (changes ? '' : ' cl-plain')} disabled={working} onClick={() => void confirm()}>{action}</button></div>
  </div></Overlay>
}
