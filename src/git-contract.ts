// Contrato del servicio Git local (solo lectura). Main es la única fuente; el renderer solo recibe datos ya acotados y redactados.
export type GitFailure = 'git-unavailable' | 'not-repository' | 'unsupported-repository' | 'unsafe-repository' | 'timeout' | 'aborted' | 'failed'
export type GitResult<T> = ({ ok: true } & T) | { ok: false; reason: GitFailure }

export interface GitRepository {
  /** La carpeta autorizada es la raíz del repositorio (false: es una subcarpeta de un repositorio mayor). */
  atRoot: boolean
  /** Ruta de la carpeta autorizada relativa a la raíz del repositorio, con `/`. Vacía en la raíz. */
  prefix: string
}
export interface GitHead {
  /** Rama local, o null si HEAD está desacoplado o es desconocido. */
  branch: string | null
  detached: boolean
  /** Null en un repositorio sin commits. */
  commit: string | null
  unborn: boolean
}
export type GitChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'typechange' | 'unmerged' | 'untracked'
export interface GitChange {
  /** Relativa a la carpeta autorizada (`../` si queda fuera de ella). */
  path: string
  from?: string
  kind: GitChangeKind
  staged: GitChangeKind | null
  unstaged: GitChangeKind | null
}
/** Operation left unfinished in the repository. Switching branches while one is in progress is never offered. */
export type GitOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect'
export interface GitStatus {
  repository: GitRepository
  head: GitHead
  upstream: string | null
  ahead: number | null
  behind: number | null
  changes: GitChange[]
  conflicts: number
  operation: GitOperation | null
  clean: boolean
  truncated: boolean
}
export interface GitCommit { hash: string; shortHash: string; author: string; date: string; subject: string }
export interface GitBranch { name: string; remote: boolean; current: boolean; commit: string; upstream: string | null; date: string | null }
export interface GitDiffFile { path: string; added: number | null; removed: number | null; binary: boolean }

export type GitSelection =
  | { workspaceId: string; folderId?: never; folderIds?: never } | { folderId: string; workspaceId?: never; folderIds?: never } | { folderIds: string[]; workspaceId?: never; folderId?: never }
/** Every request names the conversation it is for: its worktree (if any) decides the effective directory, and a request without it is refused, never answered as Local. */
export type GitRequest =
  | { action: 'status' | 'branches' | 'watch' | 'remote'; conversationId: string; selection: GitSelection; folderId?: string }
  | { action: 'log'; conversationId: string; selection: GitSelection; folderId?: string; limit?: number }
  | { action: 'diff'; conversationId: string; selection: GitSelection; folderId?: string; path?: string; mode?: 'unstaged' | 'staged' | 'head' }
  | { action: 'unwatch' }
export type GitReply =
  | { error: string }
  | { status: GitResult<{ status: GitStatus }> }
  | { branches: GitResult<{ branches: GitBranch[]; truncated: boolean }> }
  | { log: GitResult<{ commits: GitCommit[]; truncated: boolean }> }
  | { diff: GitResult<{ files: GitDiffFile[]; untracked: string[]; untrackedAdded: number; untrackedUncounted: number; patch: string; truncated: boolean }> }
  | { remote: GitResult<{ github: string | null }> }
  | { watching: boolean }
export type GitBridge = (request: GitRequest) => Promise<GitReply>
