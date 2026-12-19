import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import { folderRegistry, onFolderTrustInvalidated, pickLocalFolder, pinLocalFolder, setFolderWorktreeDefault, workspaceOperation } from '../environment'
import type { FolderRegistryItem } from '../environment-contract'
import { toast } from '../store'
import { Toggle } from './ui'
import './code-settings.css'

// Carpetas de Configuración → Code, con el diseño de Claude Desktop. La lista y Agregar carpeta
// leen el registro real (Main, E3.2). Worktree guarda la preferencia inicial de la carpeta para sesiones nuevas (Main
// vuelve a validar la elegibilidad al crear); Máximo de sesiones es solo diseño y se muestra sin acción hasta que se conecte.
const TRUST_NOTE = 'La confianza de una carpeta autoriza Local confiable con los permisos de tu usuario del sistema operativo. Local aislado todavía no está disponible. Compartir información con proveedores externos requiere una autorización independiente.'
const LISTED = 5

export function FolderSettings() {
  const [items, setItems] = useState<FolderRegistryItem[]>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++generation.current
    try {
      const result = (await folderRegistry()).filter(item => !item.removed)
      if (request === generation.current) { setItems(result); setError(false) }
    } catch { if (request === generation.current) { setItems(undefined); setError(true) } }
  }, [])
  useEffect(() => {
    void refresh()
    const unsubscribe = onFolderTrustInvalidated(() => { void refresh() })
    return () => { generation.current++; unsubscribe?.() }
  }, [refresh])
  // El registro en Configuración no concede confianza.
  const add = async () => {
    if (busy) return
    setBusy(true)
    try { if (await pickLocalFolder(true)) await refresh() }
    finally { setBusy(false) }
  }
  const togglePin = async (item: FolderRegistryItem) => {
    if (busy) return
    setBusy(true)
    try { await pinLocalFolder(item.folderId, !item.pinned); await refresh() }
    catch { toast('No se pudo guardar la fijación de la carpeta.') }
    finally { setBusy(false) }
  }
  const setWorktree = async (item: FolderRegistryItem, enabled: boolean) => {
    if (busy) return
    setBusy(true)
    try { await setFolderWorktreeDefault(item.folderId, enabled); await refresh() }
    catch { toast('No se pudo guardar la preferencia de Worktree.') }
    finally { setBusy(false) }
  }
  const remove = async (item: FolderRegistryItem) => {
    if (busy) return
    setBusy(true)
    try { if (await workspaceOperation({ action: 'remove-folder', folderId: item.folderId })) await refresh() }
    finally { setBusy(false) }
  }
  const ordered = items ? [...items.filter(item => item.pinned), ...items.filter(item => !item.pinned)] : []
  const shown = all ? ordered : ordered.slice(0, LISTED)
  const pending = ' (todavía no disponible)'
  return <section className="cs-folders" aria-label="Carpetas">
    <div className="cs-fhead">
      <div className="tx"><span className="cs-ftitle">Carpetas<button type="button" className="ib cs-help" data-tip={TRUST_NOTE} aria-label={TRUST_NOTE}><Icon n="help" s={13} /></button></span>
        {!!items?.length && <small>{Math.min(LISTED, items.length)} de {items.length} en la lista</small>}</div>
      <button className="btn" disabled={busy} onClick={() => void add()}>Agregar carpeta</button>
    </div>
    {error ? <div className="setrow"><span className="tx">No se pudo consultar el registro.</span><button className="btn" onClick={() => void refresh()}>Reintentar</button></div> :
      !items ? <div className="empty">Cargando carpetas…</div> : !items.length ? <div className="empty">Todavía no hay carpetas registradas.</div> : <>
        <div className="cs-fgrid cs-fth" aria-hidden="true"><span>Carpeta</span><span>Worktree</span><span>Máximo de sesiones</span><span /><span /></div>
        {shown.map(item => {
          const name = item.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || item.path
          return <div className="cs-fgrid cs-frow" key={item.folderId} data-folder-id={item.folderId}>
            <div className="tx"><span className="cs-fname"><span>{name}</span>{item.pinned && <em>Fijado</em>}</span><small title={item.path}>{item.path}</small></div>
            <span><Toggle on={item.worktreeDefault} disabled={busy} label={'Worktree para ' + name} onChange={on => void setWorktree(item, on)} /></span>
            <span><button type="button" className="cs-max" disabled aria-label={'Máximo de sesiones para ' + name + pending}>Predeterminado</button></span>
            <span><button type="button" className={'ib cs-pin' + (item.pinned ? ' on' : '')} disabled={busy} aria-pressed={item.pinned} aria-label={(item.pinned ? 'Desfijar ' : 'Fijar ') + name} onClick={() => void togglePin(item)}><Icon n={item.pinned ? 'pinFill' : 'pin'} s={16} /></button></span>
            <span><button type="button" className="btn" disabled={busy} aria-label={'Quitar ' + name} onClick={() => void remove(item)}>Quitar</button></span>
          </div>
        })}
        {!all && items.length > LISTED && <button type="button" className="cs-more" onClick={() => setAll(true)}>Mostrar todo</button>}
      </>}
  </section>
}
