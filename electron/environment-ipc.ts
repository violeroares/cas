import {
  LOCAL_ENVIRONMENT_ID, type Availability, type EnvironmentDescription, type EnvironmentReply, type EnvironmentRequest,
} from '../src/environment-contract'
import { modelIdentity, record } from '../src/persistence-contract'
import type { localFolders } from './local-folders'

const uuid = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 36 && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)

const only = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every(key => keys.includes(key))

export function validEnvironmentRequest(value: unknown): value is EnvironmentRequest {
  const request = record(value)
  if (!Object.hasOwn(request, 'action')) return false
  if (request.action === 'snapshot' || request.action === 'select-folder' || request.action === 'trusted-folders') return only(request, ['action'])
  if (request.action !== 'inspect' || !only(request, ['action', 'execution', 'inference'])) return false

  const execution = record(request.execution)
  if (!Object.hasOwn(request, 'execution') || !Object.hasOwn(execution, 'environmentId') ||
      !only(execution, ['environmentId', 'folderId']) ||
      !(execution.environmentId === LOCAL_ENVIRONMENT_ID || uuid(execution.environmentId)) ||
      (execution.folderId !== undefined && !uuid(execution.folderId))) return false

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
    capabilities: {
      'filesystem.read': pending,
      'filesystem.write': pending,
      'process.execute': pending,
    },
  }
}

type FolderService = ReturnType<typeof localFolders>
type FolderDialogs = { pick: () => Promise<string | null>; confirm: (canonical: string) => Promise<boolean>; active?: () => boolean }

export async function environmentRequest(value: unknown, folders?: FolderService, dialogs?: FolderDialogs): Promise<EnvironmentReply> {
  if (!validEnvironmentRequest(value)) return { error: 'Solicitud de entorno inválida.' }
  const environment = localEnvironment()
  if (value.action === 'snapshot') return { environments: [environment] }
  if (value.action === 'trusted-folders') return folders ? { folders: await folders.trustedFolders() } : { error: 'Registro de carpetas no disponible.' }
  if (value.action === 'select-folder') {
    return folders && dialogs ? folders.select(dialogs.pick, dialogs.confirm, dialogs.active) : { error: 'Selector de carpetas no disponible.' }
  }
  if (value.execution.environmentId !== environment.id) return { error: 'El entorno solicitado todavía no está disponible.' }
  const folder = value.execution.folderId ? folders ? await folders.inspect(value.execution.folderId) : {
    selection: { environmentId: environment.id, folderId: value.execution.folderId },
    trust: 'unknown' as const,
    authorizedCapabilities: [] as const,
  } : undefined
  return {
    inspection: {
      environment,
      ...(value.inference ? { inference: { selection: value.inference, location: 'unknown' } } : {}),
      ...(folder ? { folder } : {}),
      effectiveCapabilities: environment.capabilities,
    },
  }
}
