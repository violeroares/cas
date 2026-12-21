import { record } from '../src/persistence-contract'
import type { WorktreeReply, WorktreeRequest } from '../src/worktree-contract'
import { uuid, validSelection } from './git-ipc'
import type { WorktreeSessions } from './worktree-session'
import { WorktreeSessionError } from './worktree-session'
import type { SessionClosing } from './session-close'
import { WorktreeLifecycleError } from './worktree-lifecycle'
import { SessionFolderError } from './session-folders'

const only = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key))

/** Exact shapes only; the renderer names a selection or a conversation, never a path. */
export function validWorktreeRequest(value: unknown): value is WorktreeRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const request = record(value)
  if (request.action === 'eligibility') return only(request, ['action', 'selection']) && validSelection(request.selection)
  if (request.action === 'describe') return only(request, ['action', 'conversationId']) && uuid(request.conversationId)
  if (request.action === 'preview') return only(request, ['action', 'conversationId']) && uuid(request.conversationId)
  if (request.action === 'close') return only(request, ['action', 'conversationId', 'how', 'consent']) && uuid(request.conversationId) && (request.how === 'archive' || request.how === 'delete') &&
    (request.consent === undefined || typeof request.consent === 'string' && /^[0-9a-f]{64}$/.test(request.consent))
  if (request.action === 'open') return only(request, ['action', 'conversationId', 'target']) && uuid(request.conversationId) && (request.target === 'explorer' || request.target === 'terminal')
  if (request.action === 'reveal') return only(request, ['action', 'selection', 'folderId', 'target']) && validSelection(request.selection) && (request.folderId === undefined || uuid(request.folderId)) &&
    (request.target === undefined || request.target === 'explorer' || request.target === 'terminal')
  return false
}

/** Main-side entry for `worktree:request`. */
export function worktreeController(sessions: () => WorktreeSessions | undefined, closing?: () => SessionClosing | undefined) {
  return {
    async request(value: unknown): Promise<WorktreeReply> {
      const active = sessions()
      if (!active || !validWorktreeRequest(value)) return { error: 'Solicitud de worktree inválida.' }
      try {
        if (value.action === 'preview' || value.action === 'close') {
          const sessionClose = closing?.()
          if (!sessionClose) return { error: 'No se puede cerrar la sesión en este momento.' }
          return value.action === 'preview' ? { preview: await sessionClose.preview(value.conversationId) } : { closed: await sessionClose.close(value.conversationId, value.how, value.consent) }
        }
        if (value.action === 'eligibility') return { eligibility: await active.eligibility(value.selection) }
        if (value.action === 'describe') return { description: await active.describe(value.conversationId) }
        if (value.action === 'reveal') { await active.reveal(value.selection, value.folderId, value.target); return { opened: true } }
        await active.open(value.conversationId, value.target)
        return { opened: true }
      } catch (error) {
        return { error: error instanceof WorktreeSessionError || error instanceof WorktreeLifecycleError || error instanceof SessionFolderError ? error.message : 'No se pudo completar la operación de worktree.' }
      }
    },
  }
}
