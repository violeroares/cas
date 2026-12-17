import { LOCAL_ENVIRONMENT_ID, type EnvironmentBridge, type EnvironmentRequest, type FolderStatus, type SelectedFolder } from './environment-contract'
import { set, toast } from './store'

export function onFolderTrustInvalidated(listener: () => void) {
  const desktop = (window as Window & { desktop?: { onFolderTrustChanged?: (listener: () => void) => () => void } }).desktop
  return desktop?.onFolderTrustChanged?.(listener)
}

export function folderStatusLabel(status?: FolderStatus) {
  const reason = status?.availability?.status === 'unavailable' ? status.availability.reason : undefined
  const revoked = status?.trust === 'revoked'
  if (reason === 'folder-changed') return 'Identidad modificada' + (revoked ? ' · Confianza revocada' : '')
  if (reason === 'folder-unavailable') return 'Inaccesible' + (revoked ? ' · Confianza revocada' : '')
  if (revoked) return 'Confianza revocada'
  if (status?.trust === 'granted' && status.availability?.status === 'available') return 'Confiable'
  if (status?.trust === 'not-granted') return 'Sin confianza'
  return 'Sin verificar'
}

export const folderIsTrusted = (status?: FolderStatus) => status?.trust === 'granted' && status.availability?.status === 'available'
export const canRestoreFolderTrust = (status?: FolderStatus) => status?.trust === 'not-granted' && status.availability?.status === 'available' ||
  status?.trust === 'revoked' && status.availability?.status === 'unavailable' && status.availability.reason === 'revoked'

export async function restoreFolderTrust(folderId: string): Promise<boolean> {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  try {
    const result = await desktop?.environment({ action: 'reauthorize-folder', folderId })
    if (result && 'folder' in result) return true
    if (result && 'error' in result) toast(result.error)
  } catch { toast('No se pudo recuperar la confianza de la carpeta.') }
  return false
}

export async function folderRegistry() {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  const result = await desktop?.environment({ action: 'folder-registry' })
  if (!result || !('folderRegistry' in result)) throw new Error('Registro de carpetas no disponible.')
  return result.folderRegistry
}

export async function revokeFolderTrust(folderId: string) {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  const result = await desktop?.environment({ action: 'revoke-folder', folderId })
  if (!result || !('revoked' in result)) throw new Error('No se pudo revocar la confianza.')
}

export async function workspaceOperation(request: EnvironmentRequest) {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  try {
    const result = await desktop?.environment(request)
    if (!result || !('workspaceState' in result)) { toast(result && 'error' in result ? result.error : 'Registro de entornos no disponible.'); return }
    const { workspaces, selection } = result.workspaceState
    set(s => ({ prefs: { ...s.prefs, envs: workspaces, envPins: workspaces.filter(w => w.favorite).map(w => w.name) },
      defaults: { ...s.defaults, env: selection.env, workspaceId: selection.workspaceId, folder: selection.folder, folderId: selection.folderId,
        ...(request.action === 'select-workspace' ? { where: 'Local' } : {}) } }))
    return result
  } catch { toast('No se pudo guardar o consultar el entorno.') }
}

export async function trustedLocalFolders(): Promise<SelectedFolder[]> {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  const result = await desktop?.environment({ action: 'trusted-folders' })
  if (!result || !('folders' in result)) throw new Error('Registro de carpetas no disponible.')
  return result.folders
}

export async function pickLocalFolder(): Promise<SelectedFolder | undefined> {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  if (!desktop?.environment) { toast('Elegir una carpeta requiere la app de escritorio de CAS.'); return }
  try {
    const result = await desktop.environment({ action: 'select-folder' })
    if ('folder' in result) return result.folder
    if ('error' in result) toast(result.error)
  } catch { toast('No se pudo seleccionar la carpeta.') }
}

export async function inspectLocalFolder(folderId: string): Promise<FolderStatus | undefined> {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  try {
    const result = await desktop?.environment({ action: 'inspect', execution: { environmentId: LOCAL_ENVIRONMENT_ID, folderId } })
    return result && 'inspection' in result ? result.inspection.folder : undefined
  } catch { return undefined }
}
