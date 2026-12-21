/**
 * E4.4.7: archiving or deleting a Code session. Archiving releases its worktree when that can be done without losing anything; deleting also removes
 * the session's history, as Pi's session picker does. Nothing in the repository's own folder is ever touched.
 */
import type { WorktreeLinks } from './worktree-links'
import type { ReleasePreview, ReleaseResult, WorktreeLifecycle } from './worktree-lifecycle'
import type { CloseAction, CloseResult } from '../src/worktree-contract'
import { SessionFolderError, type SessionFolders } from './session-folders'

export interface ClosingSessions {
  lifecycle: WorktreeLifecycle
  links: () => WorktreeLinks | undefined
  code: () => {
    running(id: string): boolean
    hold(id: string): Promise<() => void>
    unresolved(id: string): Promise<boolean>
    forget(id: string): Promise<void>
  }
  closeProcesses: (id: string) => Promise<void>
  /** The directory of a session that started without a folder. */
  folder?: () => SessionFolders | undefined
}

export function sessionClosing(deps: ClosingSessions) {
  async function preview(conversationId: string): Promise<ReleasePreview> {
    const found = await deps.lifecycle.preview(conversationId)
    // An operation that may or may not have run keeps its directory exactly as it is.
    if (found.linked && await deps.code().unresolved(conversationId)) return { linked: true, files: [], total: 0, fingerprint: '', blocked: 'unknown-operations' }
    if (!found.linked) {
      // A directory that cannot be verified is reported when the session is deleted (nothing is deleted then); it does not stop archiving.
      const folder = await deps.folder?.()?.preview(conversationId).catch(error => { if (error instanceof SessionFolderError) return undefined; throw error })
      if (folder?.total) return { linked: false, files: folder.files, total: folder.total, fingerprint: folder.fingerprint, folder: true }
    }
    return found
  }

  async function close(conversationId: string, action: CloseAction, consent?: string): Promise<CloseResult> {
    const code = deps.code()
    const linked = !!deps.links()?.bindings(conversationId).length
    if (action === 'archive') {
      if (!linked) return { done: true }
      // A response still running keeps its worktree; archiving does not stop it.
      if (code.running(conversationId)) return { done: true, retained: 'processes' }
    }
    // A session is not deleted while it is answering: its files and processes are still in use.
    if (action === 'delete' && code.running(conversationId)) throw new SessionFolderError('unreadable', 'Esta sesión tiene una ejecución en curso. Detenela antes de eliminarla.')
    const resume = await code.hold(conversationId)
    try {
      await deps.closeProcesses(conversationId)
      let result: ReleaseResult = { released: true }
      if (linked) result = await code.unresolved(conversationId) ? { released: false, blocked: 'unknown-operations' } : await deps.lifecycle.release(conversationId, consent)
      if ('changed' in result) return { done: false, preview: result.changed }
      const retained = result.released ? result.retained : result.blocked
      if (action === 'delete') {
        // The directory of a session without a folder goes to the Recycle Bin after the list was accepted, or stays if that cannot be done.
        const discarded = await deps.folder?.()?.discard(conversationId, consent)
        if (discarded && !discarded.done) return { done: false, preview: { linked: false, files: discarded.preview.files, total: discarded.preview.total, fingerprint: discarded.preview.fingerprint, folder: true } }
        if (!result.released) deps.lifecycle.retain(conversationId, result.blocked)
        await code.forget(conversationId)
        deps.links()?.forget(conversationId)
      }
      return { done: true, ...(retained ? { retained } : {}) }
    } finally { resume() }
  }

  return { preview, close }
}
export type SessionClosing = ReturnType<typeof sessionClosing>
