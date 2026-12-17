/** CAS host contracts. Model identities retain the provider/model encoding used by the catalog and Chat. */
export interface InferenceSelection {
  model: string
  effort: string
}

/** Location of the provider endpoint, when independently verified by Main. */
export type InferenceLocation = 'local' | 'remote' | 'unknown'
export interface InferenceTarget {
  selection: InferenceSelection
  location: InferenceLocation
}

// The local environment has a reserved identity. Other persisted environments and folders
// use opaque UUIDs assigned by Main, independent of their display names or filesystem paths.
export const LOCAL_ENVIRONMENT_ID = 'local'
export type EnvironmentId = string
export type FolderId = string
export type EnvironmentKind = 'local' | 'ssh' | 'docker' | 'remote'

export interface FolderSelection {
  environmentId: EnvironmentId
  folderId: FolderId
}

export interface ExecutionSelection {
  environmentId: EnvironmentId
  folderId?: FolderId
}

export type FolderTrust = 'unknown' | 'not-granted' | 'granted' | 'revoked'
export type ExecutionCapability = 'filesystem.read' | 'filesystem.write' | 'process.execute'
export type UnavailabilityReason = 'not-implemented' | 'not-verified' | 'environment-unavailable' | 'not-authorized' | 'revoked' | 'folder-unavailable' | 'folder-changed'
export type Availability =
  | { status: 'available' }
  | { status: 'unavailable' | 'unknown'; reason: UnavailabilityReason }

/** Persistence shape for a future Main-owned authorization, independent of a folder selection. */
interface FolderGrantFields {
  folder: FolderSelection
  capabilities: readonly ExecutionCapability[]
  grantedAt: number
}
export type FolderGrant = FolderGrantFields & (
  | { trust: 'granted' }
  | { trust: 'revoked'; revokedAt: number }
)

export type FolderStatus = {
  selection: FolderSelection
  availability?: Availability
} & (
  | { trust: 'granted'; authorizedCapabilities: readonly ExecutionCapability[] }
  | { trust: Exclude<FolderTrust, 'granted'>; authorizedCapabilities: readonly [] }
)

export interface EnvironmentDescription {
  id: EnvironmentId
  kind: EnvironmentKind
  name: string
  availability: Availability
  /** Host implementation availability. A supported operation still requires authorization. */
  capabilities: Readonly<Record<ExecutionCapability, Availability>>
}

export interface EnvironmentInspection {
  environment: EnvironmentDescription
  inference?: InferenceTarget
  folder?: FolderStatus
  /** Intersection of verified host support and authorization for the requested selection. */
  effectiveCapabilities: Readonly<Record<ExecutionCapability, Availability>>
}

export interface SelectedFolder {
  selection: FolderSelection
  path: string
}

// Inspection is read-only. Main owns folder selection and issues one-use confirmation challenges.
export interface FolderTrustChallenge { token: string; path: string }
export interface FolderTrustDecision { token: string; accept: boolean }

export type EnvironmentRequest =
  | { action: 'snapshot' }
  | { action: 'inspect'; execution: ExecutionSelection; inference?: InferenceSelection }
  | { action: 'select-folder' }
  | { action: 'trusted-folders' }

export type EnvironmentReply =
  | { environments: EnvironmentDescription[] }
  | { inspection: EnvironmentInspection }
  | { folder: SelectedFolder }
  | { folders: SelectedFolder[] }
  | { cancelled: true }
  | { error: string }

export type EnvironmentBridge = (request: EnvironmentRequest) => Promise<EnvironmentReply>
