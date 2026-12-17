import { useEffect, useRef, useState } from 'react'
import type { FolderTrustChallenge, FolderTrustDecision } from '../environment-contract'
import { toast } from '../store'
import './folder-trust.css'

type TrustBridge = {
  onFolderTrust: (listener: (challenge: FolderTrustChallenge) => void) => () => void
  decideFolderTrust: (decision: FolderTrustDecision) => Promise<boolean>
  onFolderTrustCancelled: (listener: () => void) => () => void
}

export function FolderTrustHost() {
  const [challenge, setChallenge] = useState<FolderTrustChallenge>()
  const modal = useRef<HTMLDialogElement>(null)
  const busy = useRef(false)
  const currentToken = useRef<string | undefined>(undefined)
  const desktop = (window as Window & { desktop?: TrustBridge }).desktop

  useEffect(() => desktop?.onFolderTrust?.(value => { currentToken.current = value.token; busy.current = false; setChallenge(value) }), [desktop])
  useEffect(() => desktop?.onFolderTrustCancelled?.(() => { currentToken.current = undefined; busy.current = false; modal.current?.close(); setChallenge(undefined) }), [desktop])
  useEffect(() => {
    if (challenge && !modal.current?.open) modal.current?.showModal()
  }, [challenge])

  const decide = async (accept: boolean, temporary?: true) => {
    if (!challenge || busy.current) return
    busy.current = true
    try {
      if (!await desktop?.decideFolderTrust({ token: challenge.token, accept, ...(temporary ? { temporary } : {}) })) toast('La confirmación de carpeta ya no está disponible.')
    } catch { toast('No se pudo confirmar la carpeta.') }
    finally {
      if (currentToken.current === challenge.token) {
        currentToken.current = undefined
        modal.current?.close()
        setChallenge(undefined)
        busy.current = false
      }
    }
  }

  if (!challenge) return null
  return <dialog ref={modal} className="modal mdl np-confirm folder-trust" aria-labelledby="folder-trust-title" aria-describedby="folder-trust-detail"
    onCancel={event => { event.preventDefault(); void decide(false) }} onKeyDown={event => event.stopPropagation()}>
    <h2 id="folder-trust-title">{challenge.chat ? '¿Permitir que CAS consulte archivos en esta carpeta?' : '¿Confiás en esta carpeta?'}</h2>
    <div className="folder-trust-path">{challenge.path}</div>
    <p id="folder-trust-detail">{challenge.chat ? 'CAS puede consultar los archivos de esta carpeta mediante las herramientas disponibles en Chat. Al enviar una tarea, el contexto necesario puede compartirse con el proveedor seleccionado.' : 'CAS recordará tu confianza para trabajar en Local confiable desde Code, Duet y Proyectos. Cuando estén disponibles, las herramientas y comandos se ejecutarán con los permisos de tu usuario del sistema operativo y podrán acceder a archivos fuera de esta carpeta. No es un sandbox. Compartir contenido con proveedores externos requiere una autorización independiente.'}</p>
    <div className="acts3">
      <button className="btn" autoFocus onClick={() => void decide(false)}>Cancelar</button>
      {challenge.chat ? <><button className="btn" onClick={() => void decide(true)}>Permitir siempre</button><button className="btn dark" onClick={() => void decide(true, true)}>Permitir</button></> : <button className="btn dark" onClick={() => void decide(true)}>Confiar</button>}
    </div>
  </dialog>
}
