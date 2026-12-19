import type { GitSelection } from './git-contract'
import type { Conv } from './types'

/** What Git data is requested for: a conversation and its folders. The conversation decides the effective directory (its worktree, if any) and keys every cache. */
export interface GitTarget { conversationId: string; selection: GitSelection }

/** Selection of a real Code session: its environment, or the folders it was started with. */
export function gitSelection(c: Conv | undefined): GitTarget | undefined {
  if (!c || c.kind !== 'code' || c.runtime !== 'pi') return
  if (c.workspaceId) return { conversationId: c.id, selection: { workspaceId: c.workspaceId } }
  const ids = c.folderIds?.length ? c.folderIds : c.folderId ? [c.folderId] : []
  return ids.length ? { conversationId: c.id, selection: { folderIds: ids } } : undefined
}
/** Cache key: two conversations (or environments) never share Git data, even on the same folders. */
export const gitKey = (target: GitTarget) => JSON.stringify([target.conversationId, target.selection])
