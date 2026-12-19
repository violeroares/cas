// Contrato de los worktrees de CAS (E4.4.4). Main es la única fuente: resuelve elegibilidad, vínculos y rutas; el renderer solo recibe datos acotados.
import type { WorkspaceSelection } from './environment-contract'

/** Por qué una selección no puede usar Worktree. El mensaje es texto para el usuario. */
export type WorktreeIneligibleReason = 'no-folder' | 'not-trusted' | 'git-unavailable' | 'not-repository' | 'unsupported-layout' | 'nested' | 'multiple-repositories' | 'no-commits' | 'no-local-branches' | 'unavailable'
export type WorktreeEligibility =
  | { ok: true; repository: { name: string; current: string | null; branches: string[] }; shared: number }
  | { ok: false; reason: WorktreeIneligibleReason; message: string }

export type WorktreeDescription =
  | { linked: false }
  | { linked: true; usable: boolean; state: string; message?: string; branch: string; baseRef: string; baseCommit: string | null; observedBranch: string | null; path: string; root: string; folders: number }

export type WorktreeOpenTarget = 'explorer' | 'terminal'
export type WorktreeRequest =
  | { action: 'eligibility'; selection: WorkspaceSelection }
  | { action: 'describe'; conversationId: string }
  | { action: 'open'; conversationId: string; target: WorktreeOpenTarget }
  /** Shows one of the selection's own folders (the original, never a worktree) in the Explorer. Main resolves the path from the trusted registry. */
  | { action: 'reveal'; selection: WorkspaceSelection; folderId?: string; target?: WorktreeOpenTarget }
export type WorktreeReply = { error: string } | { eligibility: WorktreeEligibility } | { description: WorktreeDescription } | { opened: true }
export type WorktreeBridge = (request: WorktreeRequest) => Promise<WorktreeReply>
