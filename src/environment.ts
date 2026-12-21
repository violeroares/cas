import { LOCAL_ENVIRONMENT_ID, type EnvironmentBridge, type EnvironmentRequest, type FolderStatus, type SelectedFolder, type WorkspaceSelection } from './environment-contract'
import { getState, set, toast, updateConv } from './store'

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

export async function folderRegistry(chatSessionId?: string) {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  const result = await desktop?.environment(chatSessionId ? { action: 'chat-folder-registry', sessionId: chatSessionId } : { action: 'folder-registry' })
  if (!result || !('folderRegistry' in result)) throw new Error('Registro de carpetas no disponible.')
  return result.folderRegistry
}

/** The saved command permissions; with an id, that one is revoked first. */
export async function savedPermissions(revoke?: string) {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  const result = await desktop?.environment(revoke ? { action: 'revoke-permission', id: revoke } : { action: 'saved-permissions' })
  if (!result || !('savedPermissions' in result)) throw new Error('Permisos guardados no disponibles.')
  return result.savedPermissions
}

export async function revokeFolderTrust(folderId: string) {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  const result = await desktop?.environment({ action: 'revoke-folder', folderId })
  if (!result || !('revoked' in result)) throw new Error('No se pudo revocar la confianza.')
}

export async function pinLocalFolder(folderId: string, pinned: boolean) {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  const result = await desktop?.environment({ action: 'pin-folder', folderId, pinned })
  if (!result || !('pinned' in result)) throw new Error('No se pudo guardar la fijación de la carpeta.')
}

export async function setFolderWorktreeDefault(folderId: string, enabled: boolean) {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  const result = await desktop?.environment({ action: 'worktree-default', folderId, enabled })
  if (!result || !('worktreeDefault' in result)) throw new Error('No se pudo guardar la preferencia de worktree.')
}

export async function workspaceOperation(request: EnvironmentRequest) {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  try {
    const result = await desktop?.environment(request)
    if (!result || !('workspaceState' in result)) { if (!result || !('cancelled' in result)) toast(result && 'error' in result ? result.error : 'Registro de entornos no disponible.'); return }
    const { workspaces, selection } = result.workspaceState
    set(s => ({ prefs: { ...s.prefs, envs: workspaces, envPins: workspaces.filter(w => w.favorite).map(w => w.name) },
      defaults: { ...s.defaults, env: selection.env, workspaceId: selection.workspaceId, folder: selection.folder, folderId: selection.folderId, folderIds: selection.folderIds,
        ...(request.action === 'select-workspace' ? { where: 'Local' } : {}) } }))
    return result
  } catch { toast('No se pudo guardar o consultar el entorno.') }
}

export async function resolveWorkspaceSelection(selection: WorkspaceSelection) {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  try {
    const result = await desktop?.environment({ action: 'resolve-workspace', selection })
    if (result && 'resolvedSelection' in result) return result.resolvedSelection
    if (!result || !('cancelled' in result)) toast(result && 'error' in result ? result.error : 'Registro de entornos no disponible.')
  } catch { toast('No se pudo guardar o consultar el entorno.') }
}

export async function trustedLocalFolders(): Promise<SelectedFolder[]> {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  const result = await desktop?.environment({ action: 'trusted-folders' })
  if (!result || !('folders' in result)) throw new Error('Registro de carpetas no disponible.')
  return result.folders
}

export async function pickLocalFolder(registerOnly = false): Promise<SelectedFolder | undefined> {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  if (!desktop?.environment) { toast('Elegir una carpeta requiere la app de escritorio de CAS.'); return }
  try {
    const result = await desktop.environment({ action: registerOnly ? 'register-folder' : 'select-folder' })
    if ('folder' in result) return result.folder
    if ('error' in result) toast(result.error)
  } catch { toast('No se pudo seleccionar la carpeta.') }
}

export async function authorizeLocalFolders(folderIds: string[], chatSessionId?: string): Promise<SelectedFolder[] | undefined> {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  try {
    const result = await desktop?.environment(chatSessionId ? { action: 'authorize-chat-folders', sessionId: chatSessionId, folderIds } : { action: 'authorize-folders', folderIds })
    if (result && 'folders' in result) return result.folders
    if (result && 'error' in result) toast(result.error)
  } catch { toast('No se pudieron verificar las carpetas.') }
}

export async function inspectLocalFolder(folderId: string): Promise<FolderStatus | undefined> {
  const desktop = (window as Window & { desktop?: { environment: EnvironmentBridge } }).desktop
  try {
    const result = await desktop?.environment({ action: 'inspect', execution: { environmentId: LOCAL_ENVIRONMENT_ID, folderId } })
    return result && 'inspection' in result ? result.inspection.folder : undefined
  } catch { return undefined }
}

/** Saves the directory of a session that started without a folder as an environment, and moves the session to it. */
export async function saveSessionEnvironment(conversationId: string, value: string) {
  const name = value.trim()
  if (!name || name.length > 200 || name === 'Sin proyecto' || getState().prefs.envs?.some((env: { name: string }) => env.name === name)) { toast('Elegí otro nombre para el entorno.'); return }
  const state = await workspaceOperation({ action: 'save-session-environment', conversationId, name })
  const workspaceId = (state as { workspaceId?: string } | undefined)?.workspaceId
  if (!workspaceId) return
  updateConv(conversationId, { workspaceId, env: name })
  toast('Entorno creado')
}
