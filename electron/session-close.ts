/**
 * E4.4.7: archiving or deleting a Code session. Archiving releases its worktree when that can be done without losing anything; deleting also removes
 * the session's history, as Pi's session picker does. Nothing in the repository's own folder is ever touched.
 */
import type { WorktreeLinks } from './worktree-links'
import type { ReleasePreview, ReleaseResult, WorktreeLifecycle } from './worktree-lifecycle'
import type { CloseAction, CloseResult } from '../src/worktree-contract'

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
}

export function sessionClosing(deps: ClosingSessions) {
  async function preview(conversationId: string): Promise<ReleasePreview> {
    const found = await deps.lifecycle.preview(conversationId)
    // An operation that may or may not have run keeps its directory exactly as it is.
    if (found.linked && await deps.code().unresolved(conversationId)) return { linked: true, files: [], total: 0, fingerprint: '', blocked: 'unknown-operations' }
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
    const resume = await code.hold(conversationId)
    try {
      await deps.closeProcesses(conversationId)
      let result: ReleaseResult = { released: true }
      if (linked) result = await code.unresolved(conversationId) ? { released: false, blocked: 'unknown-operations' } : await deps.lifecycle.release(conversationId, consent)
      if ('changed' in result) return { done: false, preview: result.changed }
      const retained = result.released ? result.retained : result.blocked
      if (action === 'delete') {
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
