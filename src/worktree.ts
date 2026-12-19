import { useEffect, useState } from 'react'
import type { WorkspaceSelection } from './environment-contract'
import { folderRegistry, onFolderTrustInvalidated } from './environment'
import { toast } from './store'
import type { WorktreeBridge, WorktreeDescription, WorktreeEligibility, WorktreeOpenTarget, WorktreeReply, WorktreeRequest } from './worktree-contract'

const bridge = () => (window as Window & { desktop?: { worktree?: WorktreeBridge } }).desktop?.worktree
async function ask(request: WorktreeRequest): Promise<WorktreeReply | undefined> {
  try { return await bridge()?.(request) } catch { return undefined }
}

export { chooseWorktree, type WorktreeChoice, type WorktreeChoiceInput } from './worktree-choice'

const eligibilityCache = new Map<string, WorktreeEligibility>()
export const selectionKey = (selection: WorkspaceSelection) => JSON.stringify(selection)
export async function fetchEligibility(selection: WorkspaceSelection): Promise<WorktreeEligibility | undefined> {
  const reply = await ask({ action: 'eligibility', selection })
  const value = reply && 'eligibility' in reply ? reply.eligibility : undefined
  if (value) eligibilityCache.set(selectionKey(selection), value); else eligibilityCache.delete(selectionKey(selection))
  return value
}

/** Eligibility of the home selection, refreshed when the selection changes, the window regains focus or folder trust changes. */
export function useEligibility(selection: WorkspaceSelection | undefined): WorktreeEligibility | undefined {
  const key = selection ? selectionKey(selection) : undefined
  const [value, setValue] = useState<WorktreeEligibility | undefined>(() => key ? eligibilityCache.get(key) : undefined)
  useEffect(() => {
    if (!selection || !key) { setValue(undefined); return }
    let current = true
    const refresh = () => { void fetchEligibility(selection).then(result => { if (current) setValue(result) }) }
    setValue(eligibilityCache.get(key))
    refresh()
    addEventListener('focus', refresh)
    const off = onFolderTrustInvalidated?.(refresh)
    return () => { current = false; removeEventListener('focus', refresh); off?.() }
  }, [key])
  return value
}

/** Whether any of the folders is set to start sessions in Worktree mode (Configuración › Carpetas). */
export function useFolderDefault(folderIds: string[]): boolean {
  const key = folderIds.join(',')
  const [value, setValue] = useState(false)
  useEffect(() => {
    if (!folderIds.length) { setValue(false); return }
    let current = true
    void folderRegistry().then(items => { if (current) setValue(items.some(item => folderIds.includes(item.folderId) && item.worktreeDefault)) }, () => { if (current) setValue(false) })
    return () => { current = false }
  }, [key])
  return value
}

// ---- Active sessions -------------------------------------------------------------------------------------------------------------------------
const descriptions = new Map<string, WorktreeDescription>()
const listeners = new Set<() => void>()
export async function describeWorktree(conversationId: string): Promise<WorktreeDescription | undefined> {
  const reply = await ask({ action: 'describe', conversationId })
  const value = reply && 'description' in reply ? reply.description : undefined
  if (value) { descriptions.set(conversationId, value); listeners.forEach(listener => listener()) }
  return value
}
/** The worktree of a real Code session, read from Main (the link is stored there). Refreshed when the id changes or `refreshOn` flips (a run ended). */
export function useWorktreeInfo(conversationId: string | undefined, enabled: boolean, refreshOn?: unknown): WorktreeDescription | undefined {
  const [, force] = useState(0)
  useEffect(() => { const listener = () => force(count => count + 1); listeners.add(listener); return () => { listeners.delete(listener) } }, [])
  useEffect(() => { if (conversationId && enabled) void describeWorktree(conversationId) }, [conversationId, enabled, refreshOn])
  return conversationId && enabled ? descriptions.get(conversationId) : undefined
}

/** Shows the session's original folder in the Explorer. Main resolves the path from the trusted registry. */
export async function revealFolder(selection: WorkspaceSelection, folderId?: string, target: WorktreeOpenTarget = 'explorer') {
  const reply = await ask({ action: 'reveal', selection, ...(folderId ? { folderId } : {}), ...(target === 'terminal' ? { target } : {}) })
  if (!reply || 'error' in reply) toast(reply && 'error' in reply ? reply.error : 'No se pudo abrir el Explorador.')
}

export async function openWorktree(conversationId: string, target: WorktreeOpenTarget) {
  const reply = await ask({ action: 'open', conversationId, target })
  if (!reply || 'error' in reply) toast(reply && 'error' in reply ? reply.error : 'No se pudo completar la operación.')
}

/** Plain-language summary of a linked session's worktree, for tooltips: the real active branch next to the base and the one CAS registered. */
export function worktreeTooltip(info: Extract<WorktreeDescription, { linked: true }>, active: string | undefined, detachedCommit?: string): string {
  const lines = ['Worktree de CAS', detachedCommit ? 'HEAD desacoplado en ' + detachedCommit.slice(0, 7) : 'Rama activa: ' + (active ?? 'desconocida'), 'Rama base: ' + info.baseRef + (info.baseCommit ? ' (' + info.baseCommit.slice(0, 7) + ')' : ''), 'Rama creada por CAS: ' + info.branch, 'Ruta: ' + info.path]
  if (info.message) lines.push(info.message)
  return lines.join('\n')
}
