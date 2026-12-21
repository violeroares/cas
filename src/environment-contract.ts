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
export type LocalExecutionMode = 'local-trusted' | 'local-isolated'

export interface FolderSelection {
  environmentId: EnvironmentId
  folderId: FolderId
}

export interface ExecutionSelection {
  environmentId: EnvironmentId
  folderId?: FolderId
  folderIds?: FolderId[]
  workspaceId?: string
  mode?: LocalExecutionMode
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
  | { trust: 'granted'; authorizedCapabilities: readonly ExecutionCapability[]; localExecutionAuthorized?: boolean }
  | { trust: Exclude<FolderTrust, 'granted'>; authorizedCapabilities: readonly [] }
)

export interface EnvironmentDescription {
  id: EnvironmentId
  kind: EnvironmentKind
  name: string
  availability: Availability
  /** Host implementation availability. A supported operation still requires authorization. */
  capabilities: Readonly<Record<ExecutionCapability, Availability>>
  localExecutionModes?: Readonly<Record<LocalExecutionMode, Availability>>
}

export interface EnvironmentInspection {
  environment: EnvironmentDescription
  mode?: LocalExecutionMode
  workspaceId?: string
  inference?: InferenceTarget
  folder?: FolderStatus
  folders?: FolderStatus[]
  /** Intersection of verified host support and authorization for the requested selection. */
  effectiveCapabilities: Readonly<Record<ExecutionCapability, Availability>>
}

export interface SelectedFolder {
  selection: FolderSelection
  path: string
}

/** Named CAS workspace, separate from the execution host and model. */
export interface WorkspaceFolderInput { folderId?: string; legacyPath?: string; branch?: string }
export interface WorkspaceDraft { name: string; folders: WorkspaceFolderInput[]; machine?: 'Esta computadora' }
export interface WorkspaceRecord {
  id: string; name: string; kind: string; machine: string; host: string; repos: string[]
  folders: string[]; folderIds: Record<string, string>; worktrees: Record<string, string>; favorite: boolean
}
export type WorkspaceSelection = { workspaceId: string; folderId?: never; folderIds?: never } | { folderId: string; workspaceId?: never; folderIds?: never } | { folderIds: string[]; workspaceId?: never; folderId?: never } | { workspaceId?: undefined; folderId?: undefined; folderIds?: undefined }
export interface WorkspaceState { workspaces: WorkspaceRecord[]; selection: { workspaceId?: string; folderId?: string; folderIds?: string[]; folder?: string; env: string } }
export interface FolderRegistryItem {
  folderId: string; path: string; status: FolderStatus; canRevoke: boolean; pinned: boolean; worktreeDefault: boolean; removed: boolean; workspaces: { id: string; name: string }[]
}

/** A command the user chose to always allow in a project ("Permitir siempre"). */
export interface SavedPermission { id: string; folderId: string; project: string; path: string; directory: string; command: string; createdAt: number }

// Inspection is read-only. Main owns folder selection and issues one-use confirmation challenges.
export interface FolderTrustChallenge { token: string; path: string; chat?: true }
export interface FolderTrustDecision { token: string; accept: boolean; temporary?: true }

export type EnvironmentRequest =
  | { action: 'snapshot' }
  | { action: 'inspect'; execution: ExecutionSelection; inference?: InferenceSelection }
  | { action: 'select-folder' }
  | { action: 'register-folder' }
  | { action: 'authorize-folders'; folderIds: string[] }
  | { action: 'authorize-chat-folders'; sessionId: string; folderIds: string[] }
  | { action: 'chat-folder-registry'; sessionId: string }
  | { action: 'trusted-folders' }
  | { action: 'saved-permissions' }
  | { action: 'revoke-permission'; id: string }
  | { action: 'folder-registry' }
  | { action: 'revoke-folder'; folderId: string }
  | { action: 'pin-folder'; folderId: string; pinned: boolean }
  | { action: 'worktree-default'; folderId: string; enabled: boolean }
  | { action: 'remove-folder'; folderId: string }
  | { action: 'reauthorize-folder'; folderId: string }
  | { action: 'workspaces' }
  | { action: 'create-workspace'; draft: WorkspaceDraft }
  /** Saves the directory CAS made for a session without a folder as an environment; deleting the session no longer removes it. */
  | { action: 'save-session-environment'; conversationId: string; name: string }
  | { action: 'update-workspace'; workspaceId: string; draft: WorkspaceDraft }
  | { action: 'delete-workspace'; workspaceId: string }
  | { action: 'favorite-workspace'; workspaceId: string; favorite: boolean }
  | { action: 'select-workspace'; selection: WorkspaceSelection }
  | { action: 'resolve-workspace'; selection: WorkspaceSelection }

export type EnvironmentReply =
  | { environments: EnvironmentDescription[] }
  | { inspection: EnvironmentInspection }
  | { folder: SelectedFolder }
  | { folders: SelectedFolder[] }
  | { folderRegistry: FolderRegistryItem[] }
  | { savedPermissions: SavedPermission[] }
  | { workspaceState: WorkspaceState; workspaceId?: string }
  | { resolvedSelection: WorkspaceState['selection'] }
  | { revoked: true }
  | { pinned: boolean }
  | { worktreeDefault: boolean }
  | { cancelled: true }
  | { error: string }

export type EnvironmentBridge = (request: EnvironmentRequest) => Promise<EnvironmentReply>
