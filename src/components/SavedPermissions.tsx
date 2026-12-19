import { useCallback, useEffect, useState } from 'react'
import { Icon } from '../icons'
import { onFolderTrustInvalidated, savedPermissions } from '../environment'
import type { SavedPermission } from '../environment-contract'
import { toast } from '../store'
import './code-settings.css'

const NOTE = 'Comandos exactos que elegiste permitir siempre. Revocar uno no cambia la confianza de la carpeta.'

/** Configuración → Code: the saved command permissions of every project, each one revocable. */
export function SavedPermissions() {
  const [items, setItems] = useState<SavedPermission[]>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async (revoke?: string) => {
    try { setItems(await savedPermissions(revoke)); setError(false) }
    catch { if (revoke) toast('No se pudo revocar el permiso.'); else { setItems(undefined); setError(true) } }
  }, [])
  useEffect(() => { void load(); return onFolderTrustInvalidated(() => { void load() }) }, [load])
  const revoke = async (id: string) => { setBusy(true); await load(id); setBusy(false) }
  const projects = [...new Set((items ?? []).map(item => item.folderId))].map(folderId => items!.filter(item => item.folderId === folderId))
  return <section className="cs-folders cs-perms" aria-label="Permisos guardados">
    <div className="cs-fhead"><div className="tx"><span className="cs-ftitle">Permisos guardados<button type="button" className="ib cs-help" data-tip={NOTE} aria-label={NOTE}><Icon n="help" s={13} /></button></span>
      <small>Comandos que se ejecutan sin preguntar en cada proyecto.</small></div></div>
    {error ? <div className="setrow"><span className="tx">No se pudieron consultar los permisos.</span><button className="btn" onClick={() => void load()}>Reintentar</button></div> :
      !items ? <div className="empty">Cargando permisos…</div> : !items.length ? <div className="empty">Todavía no hay comandos guardados.</div> :
        projects.map(list => <div className="cs-pproject" key={list[0]!.folderId}>
          <div className="tx"><span className="cs-fname"><span>{list[0]!.project}</span></span><small title={list[0]!.path}>{list[0]!.path}</small></div>
          {list.map(item => <div className="cs-prow" key={item.id} data-permission-id={item.id}>
            <div className="tx"><code>{item.command}</code>{item.directory !== item.path && <small title={item.directory}>{item.directory}</small>}</div>
            <time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleDateString('es')}</time>
            <button type="button" className="btn" disabled={busy} aria-label={'Revocar ' + item.command} onClick={() => void revoke(item.id)}>Revocar</button>
          </div>)}
        </div>)}
  </section>
}
