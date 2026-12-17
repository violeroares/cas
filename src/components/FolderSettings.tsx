import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import { canRestoreFolderTrust, folderRegistry, folderStatusLabel, onFolderTrustInvalidated, restoreFolderTrust, revokeFolderTrust } from '../environment'
import type { FolderRegistryItem } from '../environment-contract'
import { toast } from '../store'

export function FolderSettings() {
  const [items, setItems] = useState<FolderRegistryItem[]>()
  const [error, setError] = useState(false)
  const [confirm, setConfirm] = useState<string>()
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const actions = useRef<Record<string, HTMLButtonElement | null>>({})
  const refresh = useCallback(async () => {
    const request = ++generation.current
    try {
      const result = await folderRegistry()
      if (request === generation.current) { setItems(result); setError(false) }
    } catch { if (request === generation.current) { setItems(undefined); setError(true) } }
  }, [])
  useEffect(() => {
    void refresh()
    const unsubscribe = onFolderTrustInvalidated(() => { void refresh() })
    return () => { generation.current++; unsubscribe?.() }
  }, [refresh])
  const cancel = (id: string) => { setConfirm(undefined); requestAnimationFrame(() => actions.current[id]?.focus()) }
  const revoke = async (id: string) => {
    if (busy || confirm !== id) return
    setBusy(true)
    try { await revokeFolderTrust(id); setConfirm(undefined); await refresh() }
    catch { toast('No se pudo revocar la confianza de la carpeta.') }
    finally { setBusy(false) }
  }
  const restore = async (id: string) => {
    if (busy) return
    setBusy(true)
    try { if (await restoreFolderTrust(id)) await refresh() }
    finally { setBusy(false) }
  }
  return <section aria-label="Carpetas confiables">
    <h3>Carpetas confiables</h3>
    <p style={{ color: 'var(--muted)', fontSize: 13, margin: '0 0 12px' }}>La confianza de una carpeta autoriza Local confiable con los permisos de tu usuario del sistema operativo. Local aislado todavía no está disponible. Compartir información con proveedores externos requiere una autorización independiente.</p>
    {error ? <div className="setrow"><span className="tx">No se pudo consultar el registro.</span><button className="btn" onClick={() => void refresh()}>Reintentar</button></div> :
      !items ? <div className="empty">Cargando carpetas…</div> : !items.length ? <div className="empty">Todavía no hay carpetas registradas.</div> : items.map(item => {
        const name = item.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || item.path
        return <div className="setrow" key={item.folderId} data-folder-id={item.folderId}>
          <Icon n="folder" s={18} />
          <div className="tx" style={{ overflowWrap: 'anywhere' }}><b>{name}</b><small>{item.path}</small><small>{folderStatusLabel(item.status)}</small>
            <small>Entornos vinculados: {item.workspaces.length ? item.workspaces.map(workspace => workspace.name).join(', ') : 'Ninguno'}</small>
            {confirm === item.folderId && <div role="alertdialog" aria-label="Confirmar revocación de confianza" style={{ marginTop: 10 }}>
              <p style={{ margin: '0 0 8px', color: 'var(--muted)' }}>La revocación afecta a todos los entornos y modos de trabajo que utilizan esta carpeta. Los archivos y los vínculos se conservan. Para recuperar la confianza tendrás que confirmarla nuevamente.</p>
              <div className="acts3"><button className="btn" autoFocus disabled={busy} onClick={() => cancel(item.folderId)}>Cancelar</button><button className="btn danger" disabled={busy} onClick={() => void revoke(item.folderId)}>Confirmar revocación</button></div>
            </div>}
          </div>
          {item.canRevoke && confirm !== item.folderId && <button ref={element => { actions.current[item.folderId] = element }} className="btn danger" disabled={busy} onClick={() => setConfirm(item.folderId)}>Revocar confianza</button>}
          {canRestoreFolderTrust(item.status) && <button className="btn" disabled={busy || !!confirm} onClick={() => void restore(item.folderId)}>Volver a confiar</button>}
        </div>
      })}
  </section>
}
