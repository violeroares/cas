// Contrato de los worktrees de CAS (E4.4.4). Main es la única fuente: resuelve elegibilidad, vínculos y rutas; el renderer solo recibe datos acotados.
import type { WorkspaceSelection } from './environment-contract'

/** Por qué una selección no puede usar Worktree. El mensaje es texto para el usuario. */
export type WorktreeIneligibleReason = 'no-folder' | 'not-trusted' | 'git-unavailable' | 'not-repository' | 'unsupported-layout' | 'nested' | 'multiple-repositories' | 'no-commits' | 'no-local-branches' | 'unavailable'
export type WorktreeEligibility =
  | { ok: true; repository: { name: string; current: string | null; branches: string[] }; shared: number }
  | { ok: false; reason: WorktreeIneligibleReason; message: string }

export type WorktreeDescription =
  | { linked: false }
  | { linked: true; usable: boolean; state: string; message?: string; branch: string; baseRef: string; baseCommit: string | null; observedBranch: string | null; released?: true; path: string; root: string; folders: number }

export interface PendingFile { path: string; status: 'new' | 'modified' | 'deleted' }
/** Why a worktree stays out of circulation instead of being released or reused. */
export type RetainedReason = 'ignored' | 'processes' | 'in-progress' | 'submodules' | 'nested-repository' | 'links' | 'hidden' | 'locked' | 'pointer' | 'unknown-operations'
export type CloseAction = 'archive' | 'delete'
/** What closing a Code session would discard, as last read by Main. */
export interface ClosePreview {
  linked: boolean; files: PendingFile[]; total: number; fingerprint: string; blocked?: RetainedReason
  /** The files are the ones in the directory CAS made for a session without a folder, which go to the Recycle Bin. */
  folder?: true
}
export type CloseResult = { done: true; retained?: RetainedReason } | { done: false; preview: ClosePreview }
export type WorktreeOpenTarget = 'explorer' | 'terminal'
export type WorktreeRequest =
  | { action: 'eligibility'; selection: WorkspaceSelection }
  | { action: 'describe'; conversationId: string }
  | { action: 'open'; conversationId: string; target: WorktreeOpenTarget }
  /** E4.4.7: what archiving or deleting would discard, and doing it. `consent` is the fingerprint of the list the user accepted. */
  | { action: 'preview'; conversationId: string }
  | { action: 'close'; conversationId: string; how: CloseAction; consent?: string }
  /** Shows one of the selection's own folders (the original, never a worktree) in the Explorer. Main resolves the path from the trusted registry. */
  | { action: 'reveal'; selection: WorkspaceSelection; folderId?: string; target?: WorktreeOpenTarget }
export type WorktreeReply = { error: string } | { eligibility: WorktreeEligibility } | { description: WorktreeDescription } | { opened: true } | { preview: ClosePreview } | { closed: CloseResult }
export type WorktreeBridge = (request: WorktreeRequest) => Promise<WorktreeReply>
