import type { ExecutionGrants } from './execution-grants'
import path from 'node:path'
import {
  LOCAL_ENVIRONMENT_ID, type Availability, type EnvironmentDescription, type EnvironmentReply, type EnvironmentRequest,
} from '../src/environment-contract'
import { modelIdentity, record } from '../src/persistence-contract'
import type { localFolders } from './local-folders'
import type { workspaces } from './workspaces'
import type { SessionFolders } from './session-folders'
import { restrictedFileAvailability } from './restricted-file-tools'

const uuid = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 36 && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)

const only = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every(key => keys.includes(key))
const folderIds = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 1000 && value.every(uuid) && new Set(value).size === value.length

function validDraft(value: unknown) {
  const draft = record(value)
  if (!only(draft, ['name', 'folders', 'machine']) || !Object.hasOwn(draft, 'name') || !Object.hasOwn(draft, 'folders') ||
      typeof draft.name !== 'string' || draft.name !== draft.name.trim() || !draft.name || draft.name.length > 200 || draft.name === 'Sin proyecto' ||
      (draft.machine !== undefined && draft.machine !== 'Esta computadora') || !Array.isArray(draft.folders) || draft.folders.length > 1000) return false
  const seen = new Set<string>()
  return draft.folders.every(raw => {
    const folder = record(raw)
    if (!only(folder, ['folderId', 'legacyPath', 'branch']) || (folder.folderId !== undefined ? !uuid(folder.folderId) || folder.legacyPath !== undefined : typeof folder.legacyPath !== 'string' || !folder.legacyPath || folder.legacyPath.length > 4096) ||
      (folder.branch !== undefined && (typeof folder.branch !== 'string' || !/^[A-Za-z0-9._/-]{1,120}$/.test(folder.branch)))) return false
    const key = String(folder.folderId ?? folder.legacyPath)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function validEnvironmentRequest(value: unknown): value is EnvironmentRequest {
  const request = record(value)
  if (!Object.hasOwn(request, 'action')) return false
  if (request.action === 'snapshot' || request.action === 'select-folder' || request.action === 'register-folder' || request.action === 'trusted-folders' || request.action === 'folder-registry' || request.action === 'saved-permissions' || request.action === 'workspaces') return only(request, ['action'])
  if (request.action === 'revoke-permission') return only(request, ['action', 'id']) && uuid(request.id)
  if (request.action === 'chat-folder-registry') return only(request, ['action', 'sessionId']) && uuid(request.sessionId)
  if (request.action === 'authorize-chat-folders') return only(request, ['action', 'sessionId', 'folderIds']) && uuid(request.sessionId) && folderIds(request.folderIds)
  if (request.action === 'authorize-folders') return only(request, ['action', 'folderIds']) && folderIds(request.folderIds)
  if (request.action === 'revoke-folder' || request.action === 'reauthorize-folder' || request.action === 'remove-folder') return only(request, ['action', 'folderId']) && Object.hasOwn(request, 'folderId') && uuid(request.folderId)
  if (request.action === 'worktree-default') return only(request, ['action', 'folderId', 'enabled']) && Object.hasOwn(request, 'folderId') && uuid(request.folderId) && typeof request.enabled === 'boolean'
  if (request.action === 'pin-folder') return only(request, ['action', 'folderId', 'pinned']) && Object.hasOwn(request, 'folderId') && uuid(request.folderId) && Object.hasOwn(request, 'pinned') && typeof request.pinned === 'boolean'
  if (request.action === 'create-workspace') return only(request, ['action', 'draft']) && validDraft(request.draft)
  if (request.action === 'save-session-environment') return only(request, ['action', 'conversationId', 'name']) && uuid(request.conversationId) && validDraft({ name: request.name, folders: [] })
  if (request.action === 'update-workspace') return only(request, ['action', 'workspaceId', 'draft']) && uuid(request.workspaceId) && validDraft(request.draft)
  if (request.action === 'delete-workspace') return only(request, ['action', 'workspaceId']) && uuid(request.workspaceId)
  if (request.action === 'favorite-workspace') return only(request, ['action', 'workspaceId', 'favorite']) && uuid(request.workspaceId) && typeof request.favorite === 'boolean'
  if (request.action === 'select-workspace' || request.action === 'resolve-workspace') {
    const selection = record(request.selection)
    return only(request, ['action', 'selection']) && Object.hasOwn(request, 'selection') && request.selection !== null && typeof request.selection === 'object' && !Array.isArray(request.selection) &&
      only(selection, ['workspaceId', 'folderId', 'folderIds']) && (Object.keys(selection).length === 0 || Object.keys(selection).length === 1 &&
        (Object.hasOwn(selection, 'workspaceId') && uuid(selection.workspaceId) || Object.hasOwn(selection, 'folderId') && uuid(selection.folderId) || Object.hasOwn(selection, 'folderIds') && folderIds(selection.folderIds)))
  }
  if (request.action !== 'inspect' || !only(request, ['action', 'execution', 'inference'])) return false

  const execution = record(request.execution)
  if (!Object.hasOwn(request, 'execution') || !Object.hasOwn(execution, 'environmentId') ||
      !only(execution, ['environmentId', 'folderId', 'folderIds', 'workspaceId', 'mode']) ||
      !(execution.environmentId === LOCAL_ENVIRONMENT_ID || uuid(execution.environmentId)) ||
      (execution.mode !== undefined && execution.mode !== 'local-trusted' && execution.mode !== 'local-isolated') ||
      (execution.folderIds !== undefined && (!folderIds(execution.folderIds) || execution.workspaceId !== undefined || execution.folderId !== undefined && !execution.folderIds.includes(String(execution.folderId)))) ||
      (execution.folderId !== undefined && !uuid(execution.folderId)) || (execution.workspaceId !== undefined && !uuid(execution.workspaceId))) return false

  if (request.inference === undefined) return true
  const inference = record(request.inference)
  return Object.hasOwn(request, 'inference') && Object.hasOwn(inference, 'model') && Object.hasOwn(inference, 'effort') &&
    only(inference, ['model', 'effort']) && !!modelIdentity(inference.model) &&
    typeof inference.effort === 'string' && inference.effort.length <= 100
}

function localEnvironment(): EnvironmentDescription {
  const pending: Availability = { status: 'unavailable', reason: 'not-implemented' }
  return {
    id: LOCAL_ENVIRONMENT_ID,
    kind: 'local',
    name: 'Local',
    availability: pending,
    localExecutionModes: { 'local-trusted': pending, 'local-isolated': { status: 'unavailable', reason: 'not-verified' } },
    capabilities: {
      'filesystem.read': restrictedFileAvailability,
      'filesystem.write': restrictedFileAvailability,
      'process.execute': pending,
    },
  }
}

type FolderService = ReturnType<typeof localFolders>
type FolderDialogs = { pick: () => Promise<string | null>; confirm: (canonical: string) => Promise<boolean>; confirmChat?: (canonical: string) => Promise<boolean | 'temporary'>; active?: () => boolean }

async function authorizeFolders(ids: string[], folders: FolderService, dialogs?: FolderDialogs): Promise<EnvironmentReply> {
  const selected = []
  for (const folderId of ids) {
    const root = await folders.trustedRoot(folderId)
    if (root) { selected.push({ selection: { environmentId: LOCAL_ENVIRONMENT_ID, folderId }, path: root.path }); continue }
    if (!dialogs) return { error: 'La carpeta requiere confianza.' }
    const result = await folders.reauthorize(folderId, dialogs.confirm, dialogs.active)
    if (!('folder' in result)) return result
    selected.push(result.folder)
  }
  for (const folderId of ids) if (!await folders.trustedRoot(folderId)) return { error: 'La confianza de la carpeta cambió.' }
  return { folders: selected }
}

export async function environmentRequest(value: unknown, folders?: FolderService, dialogs?: FolderDialogs, spaces?: ReturnType<typeof workspaces>, grants?: Pick<ExecutionGrants, 'list' | 'revoke'>, sessionDirs?: Pick<SessionFolders, 'find' | 'keep'>): Promise<EnvironmentReply> {
  if (!validEnvironmentRequest(value)) return { error: 'Solicitud de entorno inválida.' }
  const environment = localEnvironment()
  if (value.action === 'snapshot') return { environments: [environment] }
  if (value.action === 'trusted-folders') return folders ? { folders: await folders.trustedFolders() } : { error: 'Registro de carpetas no disponible.' }
  if (value.action === 'chat-folder-registry') return folders ? { folderRegistry: await folders.chatRegistry(value.sessionId) } : { error: 'Registro de carpetas no disponible.' }
  if (value.action === 'authorize-chat-folders') {
    if (!folders || !dialogs?.confirmChat) return { error: 'Selector de carpetas no disponible.' }
    const selected = []
    for (const folderId of value.folderIds) {
      const result = await folders.authorizeChat(folderId, value.sessionId, dialogs.confirmChat, dialogs.active)
      if (!('folder' in result)) return result
      selected.push(result.folder)
    }
    for (const folderId of value.folderIds) if (!await folders.trustedRoot(folderId, value.sessionId)) return { error: 'La autorización de carpeta cambió.' }
    return { folders: selected }
  }
  if (value.action === 'folder-registry') return folders ? { folderRegistry: await folders.registry() } : { error: 'Registro de carpetas no disponible.' }
  // Only the interface reaches this channel; the agent has no tool that does. Revoking removes one command and leaves the folder's trust as it is.
  if (value.action === 'saved-permissions' || value.action === 'revoke-permission') {
    if (!folders || !grants) return { error: 'Permisos guardados no disponibles.' }
    if (value.action === 'revoke-permission') grants.revoke(value.id)
    const paths = new Map((await folders.registry()).map(item => [item.folderId, item.path]))
    return { savedPermissions: grants.list().flatMap(grant => {
      const folder = paths.get(grant.folderId)
      if (grant.scope !== 'project' || !folder) return []
      return [{ id: grant.id, folderId: grant.folderId, project: path.basename(folder) || folder, path: folder, directory: grant.cwd ?? folder, command: grant.command ?? '', createdAt: grant.createdAt }]
    }) }
  }
  if (value.action === 'select-folder') {
    return folders && dialogs ? folders.select(dialogs.pick, dialogs.confirm, dialogs.active) : { error: 'Selector de carpetas no disponible.' }
  }
  if (value.action === 'register-folder') return folders && dialogs ? folders.register(dialogs.pick, dialogs.active) : { error: 'Selector de carpetas no disponible.' }
  if (value.action === 'authorize-folders') return folders ? authorizeFolders(value.folderIds, folders, dialogs) : { error: 'Registro de carpetas no disponible.' }
  if (value.action === 'reauthorize-folder') return folders && dialogs ? folders.reauthorize(value.folderId, dialogs.confirm, dialogs.active) : { error: 'Confirmación de carpeta no disponible.' }
  if (value.action === 'revoke-folder') {
    try { return folders?.revoke(value.folderId) ? { revoked: true } : { error: 'Carpeta desconocida.' } }
    catch { return { error: 'No se pudo revocar la confianza.' } }
  }
  if (value.action === 'worktree-default') {
    try { return folders?.setWorktreeDefault(value.folderId, value.enabled) ? { worktreeDefault: value.enabled } : { error: 'Carpeta desconocida.' } }
    catch { return { error: 'No se pudo guardar la preferencia de worktree.' } }
  }
  if (value.action === 'pin-folder') {
    try { return folders?.pin(value.folderId, value.pinned) ? { pinned: value.pinned } : { error: 'Carpeta desconocida.' } }
    catch { return { error: 'No se pudo guardar la fijación de la carpeta.' } }
  }
  if (value.action === 'remove-folder') {
    if (!folders || !spaces) return { error: 'Registro de carpetas no disponible.' }
    try { return folders.remove(value.folderId) ? { workspaceState: spaces.state() } : { error: 'Carpeta desconocida o ya quitada.' } }
    catch { return { error: 'No se pudo quitar la carpeta.' } }
  }
  if (value.action !== 'inspect') {
    if (!spaces) return { error: 'Registro de entornos no disponible.' }
    try {
      let workspaceId: string | undefined
      if (value.action === 'create-workspace') workspaceId = await spaces.save(value.draft)
      else if (value.action === 'save-session-environment') {
        const own = sessionDirs?.find(value.conversationId)
        if (!own) return { error: 'Esta sesión no tiene una carpeta propia para guardar.' }
        workspaceId = await spaces.save({ name: value.name, folders: [{ folderId: own.folderId }] })
        sessionDirs!.keep(value.conversationId)
      }
      else if (value.action === 'update-workspace') workspaceId = await spaces.save(value.draft, value.workspaceId)
      else if (value.action === 'delete-workspace') spaces.remove(value.workspaceId)
      else if (value.action === 'favorite-workspace') spaces.favorite(value.workspaceId, value.favorite)
      else if (value.action === 'select-workspace' || value.action === 'resolve-workspace') {
        const ids = value.selection.folderIds ?? (value.selection.folderId ? [value.selection.folderId] : value.selection.workspaceId ? Object.values(spaces.state().workspaces.find(item => item.id === value.selection.workspaceId)?.folderIds ?? {}) : [])
        if (ids.length && folders && dialogs) {
          const authorized = await authorizeFolders(ids, folders, dialogs)
          if (!('folders' in authorized)) return authorized
        }
        if (value.action === 'resolve-workspace') return { resolvedSelection: await spaces.resolveSelection(value.selection) }
        await spaces.select(value.selection)
      }
      return { workspaceState: spaces.state(), ...(workspaceId ? { workspaceId } : {}) }
    } catch { return { error: 'No se pudo completar la operación del entorno.' } }
  }
  if (value.execution.environmentId !== environment.id) return { error: 'El entorno solicitado todavía no está disponible.' }
  if (value.execution.workspaceId) {
    const workspace = spaces?.describe(value.execution.workspaceId)
    if (!workspace || workspace.kind !== 'Local' || workspace.machine !== 'Esta computadora' || value.execution.folderId && !spaces?.contains(value.execution.workspaceId, value.execution.folderId)) return { error: 'La carpeta o el espacio de trabajo no están disponibles para esta selección.' }
  }
  const folder = value.execution.folderId ? folders ? await folders.inspect(value.execution.folderId) : {
    selection: { environmentId: environment.id, folderId: value.execution.folderId },
    trust: 'unknown' as const,
    authorizedCapabilities: [] as const,
  } : undefined
  const selectedFolders = value.execution.folderIds && folders ? await Promise.all(value.execution.folderIds.map(id => folders.inspect(id))) : undefined
  return {
    inspection: {
      environment,
      ...(value.execution.mode ? { mode: value.execution.mode } : {}),
      ...(value.execution.workspaceId ? { workspaceId: value.execution.workspaceId } : {}),
      ...(value.inference ? { inference: { selection: value.inference, location: 'unknown' } } : {}),
      ...(folder ? { folder } : {}),
      ...(selectedFolders ? { folders: selectedFolders } : {}),
      effectiveCapabilities: value.execution.mode === 'local-isolated' ? {
        'filesystem.read': { status: 'unavailable', reason: 'not-verified' },
        'filesystem.write': { status: 'unavailable', reason: 'not-verified' },
        'process.execute': { status: 'unavailable', reason: 'not-verified' },
      } : environment.capabilities,
    },
  }
}
