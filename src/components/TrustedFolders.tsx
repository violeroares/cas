import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import { folderRegistry, onFolderTrustInvalidated, pickLocalFolder, revokeFolderTrust } from '../environment'
import type { FolderRegistryItem } from '../environment-contract'
import { toast } from '../store'
import './trusted-folders.css'

// «Carpetas de confianza» (Claude Desktop). It shows the trust records of the shared folder registry: the same ones Chat and Code use.
// Trust is separate from the folders listed in Code and from the folders in a conversation's context.
export function TrustedFolders() {
  const [open, setOpen] = useState(false)
  return <><div className="setrow"><div className="tx">Carpetas de confianza<small>CAS puede usar todo lo que hay en estas carpetas.</small></div>
    <button className="btn" aria-label="Administrar carpetas de confianza" onClick={() => setOpen(true)}>Administrar</button></div>
    {open && <TrustedFoldersModal close={() => setOpen(false)} />}</>
}

function TrustedFoldersModal({ close }: { close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null)
  const [items, setItems] = useState<FolderRegistryItem[]>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++generation.current
    try {
      // Folders taken off the Code list keep their trust, so they are listed here too.
      const result = (await folderRegistry()).filter(item => item.canRevoke)
      if (request === generation.current) { setItems(result); setError(false) }
    } catch { if (request === generation.current) { setItems(undefined); setError(true) } }
  }, [])
  useEffect(() => {
    if (!modal.current?.open) modal.current?.showModal()
    void refresh()
    const unsubscribe = onFolderTrustInvalidated(() => { void refresh() })
    return () => { generation.current++; unsubscribe?.() }
  }, [refresh])
  const run = async (action: () => Promise<unknown>, failure: string) => {
    if (busy) return
    setBusy(true)
    try { await action(); await refresh() }
    catch { toast(failure) }
    finally { setBusy(false) }
  }
  return <dialog ref={modal} className="modal tf" aria-labelledby="tf-title" aria-describedby="tf-detail"
    onCancel={event => { event.preventDefault(); close() }} onKeyDown={event => event.stopPropagation()}>
    <div className="tf-head"><h2 id="tf-title">Carpetas de confianza</h2><button type="button" className="ib" aria-label="Cerrar" onClick={close}><Icon n="x" s={16} /></button></div>
    <p id="tf-detail">Cuando confías en una carpeta de este equipo, permites que CAS la use, con su contenido, con los permisos de tu usuario de Windows: los comandos pueden acceder también a archivos fuera de ella. Confiar en una carpeta no la agrega a las sesiones nuevas. Si se te pide permitir una carpeta de confianza cuando la agregas a una sesión, vuelve a agregarla aquí.</p>
    <div className="tf-list">
      {error ? <div className="tf-row"><span>No se pudo consultar el registro.</span></div> : !items ? <div className="tf-empty">Cargando carpetas…</div> :
        !items.length ? <div className="tf-empty">Todavía no hay carpetas de confianza.</div> : items.map(item => <div className="tf-row" key={item.folderId}>
          <Icon n="folder" s={16} /><span title={item.path}>{item.path}</span>
          <button type="button" className="ib" disabled={busy} aria-label={'Quitar confianza de ' + item.path} onClick={() => void run(() => revokeFolderTrust(item.folderId), 'No se pudo quitar la confianza.')}><Icon n="x" s={15} /></button>
        </div>)}
    </div>
    <div className="tf-foot">
      <button type="button" className="btn" disabled={busy} onClick={() => void run(pickLocalFolder, 'No se pudo agregar la carpeta.')}><Icon n="plus" s={15} />Agregar carpeta</button>
      <button type="button" className="btn dark" autoFocus onClick={close}>Listo</button>
    </div>
  </dialog>
}
