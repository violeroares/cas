// E4.4.7: archiving and deleting a session from any menu. For a real Code session Main decides what can be released and what has to be shown first.
import { deleteConv, getState, openModal, toast, updateConv } from './store'
import { describeWorktree } from './worktree'
import type { ClosePreview, CloseResult, RetainedReason, WorktreeBridge, WorktreeReply, WorktreeRequest } from './worktree-contract'

const bridge = () => (window as Window & { desktop?: { worktree?: WorktreeBridge } }).desktop?.worktree
async function ask(request: WorktreeRequest): Promise<WorktreeReply> {
  try { return await bridge()!(request) } catch { return { error: 'No se pudo completar la operación.' } }
}
const REASONS: Record<RetainedReason, string> = {
  ignored: 'tiene archivos ignorados por Git', processes: 'todavía hay una ejecución en curso', 'in-progress': 'hay una operación de Git sin terminar',
  submodules: 'contiene submódulos', 'nested-repository': 'contiene otro repositorio', links: 'contiene enlaces a otras carpetas', hidden: 'tiene cambios ocultos para Git',
  locked: 'está bloqueado', pointer: 'su vínculo con el repositorio no coincide', 'unknown-operations': 'tiene una operación con resultado desconocido',
}
export const retainedText = (reason: RetainedReason) => `El worktree de esta sesión se conserva en disco porque ${REASONS[reason]}.`

/** Real Code sessions are the ones Main can have a worktree or a history for. */
const real = (id: string) => { const conv = getState().convs.find(c => c.id === id); return !!bridge() && conv?.kind === 'code' && conv.runtime === 'pi' }

export async function previewClose(id: string): Promise<ClosePreview | { error: string }> {
  if (!real(id)) return { linked: false, files: [], total: 0, fingerprint: '' }
  const reply = await ask({ action: 'preview', conversationId: id })
  return 'preview' in reply ? reply.preview : { error: 'error' in reply ? reply.error : 'No se pudo revisar el worktree.' }
}

async function close(id: string, how: 'archive' | 'delete', consent?: string): Promise<CloseResult | { error: string }> {
  if (!real(id)) return { done: true }
  const reply = await ask({ action: 'close', conversationId: id, how, ...(consent ? { consent } : {}) })
  return 'closed' in reply ? reply.closed : { error: 'error' in reply ? reply.error : 'No se pudo completar la operación.' }
}

/** Finishes the action the user chose. Returns a newer list when the files changed since they were shown: it has to be confirmed again. */
export async function finishClose(id: string, how: 'archive' | 'delete', consent?: string): Promise<ClosePreview | undefined> {
  const result = await close(id, how, consent)
  if ('error' in result) { toast(result.error); return undefined }
  if (!result.done) return result.preview
  if (how === 'delete') deleteConv(id)
  else { updateConv(id, { archived: true }); toast('Archivado'); if (real(id)) void describeWorktree(id) }
  if (result.retained) toast(retainedText(result.retained))
  return undefined
}

/** Archiving asks only when something would be discarded. */
export async function archiveConv(id: string) {
  const preview = await previewClose(id)
  if ('error' in preview) { toast(preview.error); return }
  // The directory of a session without a folder is kept when archiving: only deleting sends it to the Recycle Bin.
  if (preview.total && !preview.blocked && !preview.folder) { openModal({ k: 'closeSession', id, how: 'archive' }); return }
  const newer = await finishClose(id, 'archive')
  if (newer) openModal({ k: 'closeSession', id, how: 'archive' })
}

export const unarchiveConv = (id: string) => updateConv(id, { archived: false })
