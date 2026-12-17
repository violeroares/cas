import { LOCAL_ENVIRONMENT_ID, type EnvironmentBridge, type FolderStatus, type SelectedFolder } from './environment-contract'
import { toast } from './store'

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
