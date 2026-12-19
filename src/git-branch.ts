import type { GitStatus } from './git-contract'
import type { WorkspaceRecord } from './environment-contract'
import type { Conv } from './types'

// Reglas puras del cambio de rama desde el selector (E4.3.4).
/** Folder ids a session works on (its environment's folders, or the folders it was started with). */
export function sessionFolderIds(c: Conv, envs: readonly WorkspaceRecord[]): string[] {
  if (c.workspaceId) return Object.values(envs.find(env => env.id === c.workspaceId)?.folderIds ?? {})
  return c.folderIds?.length ? c.folderIds : c.folderId ? [c.folderId] : []
}

/** Another session with a run in progress on any of the same folders (the working tree is shared). */
export function otherSessionRunning(c: Conv, convs: readonly Conv[], busy: readonly string[], envs: readonly WorkspaceRecord[]): boolean {
  const mine = new Set(sessionFolderIds(c, envs))
  if (!mine.size) return false
  return convs.some(other => other.id !== c.id && busy.includes(other.id) && sessionFolderIds(other, envs).some(id => mine.has(id)))
}

/** Branch changes are only offered with confirmed state: no run in progress here or elsewhere, no unfinished merge/rebase, no conflicts. */
export function canChangeBranch(status: GitStatus | undefined, busy: boolean, othersRunning: boolean): boolean {
  return !!status && !busy && !othersRunning && !status.operation && status.conflicts === 0 && !status.head.unborn
}

/** CAS creates one `cas/wt-…` branch per worktree. The selector lists the local branches, but hides the ones that belong to other sessions' worktrees (the session's own stays). */
export const selectableBranches = <T extends { name: string; remote?: boolean }>(branches: readonly T[], own?: string): T[] =>
  branches.filter(item => !item.remote && (!/^cas\/wt-/.test(item.name) || item.name === own))

/** The text placed in the composer when a branch is chosen (as Claude Desktop does). The user edits it and decides when to send it; protections against discarding work live in Code's system prompt. */
export const branchChangeRequest = (name: string): string => `Cambia a la rama \`${name}\`.`
