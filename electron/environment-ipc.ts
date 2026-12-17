import {
  LOCAL_ENVIRONMENT_ID, type Availability, type EnvironmentDescription, type EnvironmentReply, type EnvironmentRequest,
} from '../src/environment-contract'
import { modelIdentity, record } from '../src/persistence-contract'
import type { localFolders } from './local-folders'
import type { workspaces } from './workspaces'
import { restrictedFileAvailability } from './restricted-file-tools'

const uuid = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 36 && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)

const only = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every(key => keys.includes(key))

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
  if (request.action === 'snapshot' || request.action === 'select-folder' || request.action === 'trusted-folders' || request.action === 'folder-registry' || request.action === 'workspaces') return only(request, ['action'])
  if (request.action === 'revoke-folder' || request.action === 'reauthorize-folder') return only(request, ['action', 'folderId']) && Object.hasOwn(request, 'folderId') && uuid(request.folderId)
  if (request.action === 'create-workspace') return only(request, ['action', 'draft']) && validDraft(request.draft)
  if (request.action === 'update-workspace') return only(request, ['action', 'workspaceId', 'draft']) && uuid(request.workspaceId) && validDraft(request.draft)
  if (request.action === 'delete-workspace') return only(request, ['action', 'workspaceId']) && uuid(request.workspaceId)
  if (request.action === 'favorite-workspace') return only(request, ['action', 'workspaceId', 'favorite']) && uuid(request.workspaceId) && typeof request.favorite === 'boolean'
  if (request.action === 'select-workspace') {
    const selection = record(request.selection)
    return only(request, ['action', 'selection']) && Object.hasOwn(request, 'selection') && request.selection !== null && typeof request.selection === 'object' && !Array.isArray(request.selection) &&
      only(selection, ['workspaceId', 'folderId']) && (Object.keys(selection).length === 0 && selection.workspaceId === undefined && selection.folderId === undefined || Object.keys(selection).length === 1 &&
        (Object.hasOwn(selection, 'workspaceId') && uuid(selection.workspaceId) && selection.folderId === undefined || Object.hasOwn(selection, 'folderId') && uuid(selection.folderId) && selection.workspaceId === undefined))
  }
  if (request.action !== 'inspect' || !only(request, ['action', 'execution', 'inference'])) return false

  const execution = record(request.execution)
  if (!Object.hasOwn(request, 'execution') || !Object.hasOwn(execution, 'environmentId') ||
      !only(execution, ['environmentId', 'folderId', 'workspaceId', 'mode']) ||
      !(execution.environmentId === LOCAL_ENVIRONMENT_ID || uuid(execution.environmentId)) ||
      (execution.mode !== undefined && execution.mode !== 'local-trusted' && execution.mode !== 'local-isolated') ||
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
type FolderDialogs = { pick: () => Promise<string | null>; confirm: (canonical: string) => Promise<boolean>; active?: () => boolean }

export async function environmentRequest(value: unknown, folders?: FolderService, dialogs?: FolderDialogs, spaces?: ReturnType<typeof workspaces>): Promise<EnvironmentReply> {
  if (!validEnvironmentRequest(value)) return { error: 'Solicitud de entorno inválida.' }
  const environment = localEnvironment()
  if (value.action === 'snapshot') return { environments: [environment] }
  if (value.action === 'trusted-folders') return folders ? { folders: await folders.trustedFolders() } : { error: 'Registro de carpetas no disponible.' }
  if (value.action === 'folder-registry') return folders ? { folderRegistry: await folders.registry() } : { error: 'Registro de carpetas no disponible.' }
  if (value.action === 'select-folder') {
    return folders && dialogs ? folders.select(dialogs.pick, dialogs.confirm, dialogs.active) : { error: 'Selector de carpetas no disponible.' }
  }
  if (value.action === 'reauthorize-folder') return folders && dialogs ? folders.reauthorize(value.folderId, dialogs.confirm, dialogs.active) : { error: 'Confirmación de carpeta no disponible.' }
  if (value.action === 'revoke-folder') {
    try { return folders?.revoke(value.folderId) ? { revoked: true } : { error: 'Carpeta desconocida.' } }
    catch { return { error: 'No se pudo revocar la confianza.' } }
  }
  if (value.action !== 'inspect') {
    if (!spaces) return { error: 'Registro de entornos no disponible.' }
    try {
      let workspaceId: string | undefined
      if (value.action === 'create-workspace') workspaceId = await spaces.save(value.draft)
      else if (value.action === 'update-workspace') workspaceId = await spaces.save(value.draft, value.workspaceId)
      else if (value.action === 'delete-workspace') spaces.remove(value.workspaceId)
      else if (value.action === 'favorite-workspace') spaces.favorite(value.workspaceId, value.favorite)
      else if (value.action === 'select-workspace') await spaces.select(value.selection)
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
  return {
    inspection: {
      environment,
      ...(value.execution.mode ? { mode: value.execution.mode } : {}),
      ...(value.execution.workspaceId ? { workspaceId: value.execution.workspaceId } : {}),
      ...(value.inference ? { inference: { selection: value.inference, location: 'unknown' } } : {}),
      ...(folder ? { folder } : {}),
      effectiveCapabilities: value.execution.mode === 'local-isolated' ? {
        'filesystem.read': { status: 'unavailable', reason: 'not-verified' },
        'filesystem.write': { status: 'unavailable', reason: 'not-verified' },
        'process.execute': { status: 'unavailable', reason: 'not-verified' },
      } : environment.capabilities,
    },
  }
}
