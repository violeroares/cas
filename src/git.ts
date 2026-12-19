import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { GitBranch, GitBridge, GitDiffFile, GitFailure, GitReply, GitRequest, GitSelection, GitStatus } from './git-contract'
import { useS } from './store'
import { gitKey, gitSelection, type GitTarget } from './git-target'
import { useChatPhase } from './chat-state'
import type { Conv } from './types'

// Estado Git de la sesión de Code visible. Main es la fuente; aquí solo se guarda lo último recibido.
// Nada se inventa: sin datos confirmados, la vista queda vacía (`loading` o `reason`).
export interface GitDiffView { files: GitDiffFile[]; untracked: string[]; untrackedAdded: number; untrackedUncounted: number; patch: string; truncated: boolean }
export interface GitView {
  loading: boolean
  status?: GitStatus
  branches?: GitBranch[]
  diff?: GitDiffView
  /** Motivo por el que no hay datos de Git. `unavailable` cubre carpeta sin confianza o servicio ausente. */
  reason?: GitFailure | 'unavailable'
}
type Want = { branches?: boolean; diff?: boolean }
interface Demand { target: GitTarget; users: number; branches: number; diff: number }

const bridge = () => (window as Window & { desktop?: { git?: GitBridge; onGitChanged?: (listener: () => void) => () => void } }).desktop
const views = new Map<string, GitView>()
const demand = new Map<string, Demand>()
const listeners = new Set<() => void>()
const running = new Map<string, { again: boolean }>()
let watched: string | undefined
let wired = false

const emit = () => listeners.forEach(listener => listener())
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

const keyOf = gitKey
const requestFor = (target: GitTarget) => ({ conversationId: target.conversationId, selection: target.selection })

function put(key: string, patch: Partial<GitView>) {
  views.set(key, { ...views.get(key), loading: false, ...patch })
  emit()
}
async function ask(request: GitRequest): Promise<GitReply | undefined> {
  try { return await bridge()?.git?.(request) } catch { return undefined }
}

async function load(key: string) {
  const wanted = demand.get(key)
  if (!wanted) return
  const current = running.get(key)
  if (current) { current.again = true; return }
  running.set(key, { again: false })
  try {
    const status = await ask({ action: 'status', ...requestFor(wanted.target) })
    const result = status && 'status' in status ? status.status : undefined
    if (!result) { put(key, { status: undefined, branches: undefined, diff: undefined, reason: 'unavailable' }); return }
    if (!result.ok) { put(key, { status: undefined, branches: undefined, diff: undefined, reason: result.reason }); return }
    const next: Partial<GitView> = { status: result.status, reason: undefined }
    if (wanted.branches) {
      const reply = await ask({ action: 'branches', ...requestFor(wanted.target) })
      next.branches = reply && 'branches' in reply && reply.branches.ok ? reply.branches.branches : undefined
    }
    if (wanted.diff) {
      const reply = await ask({ action: 'diff', ...requestFor(wanted.target), mode: 'head' })
      next.diff = reply && 'diff' in reply && reply.diff.ok ? { files: reply.diff.files, untracked: reply.diff.untracked, untrackedAdded: reply.diff.untrackedAdded, untrackedUncounted: reply.diff.untrackedUncounted, patch: reply.diff.patch, truncated: reply.diff.truncated } : undefined
    }
    put(key, next)
  } finally {
    const again = running.get(key)?.again
    running.delete(key)
    if (again) void load(key)
  }
}
const refreshAll = () => { for (const key of demand.keys()) void load(key) }

function wire() {
  if (wired) return
  wired = true
  bridge()?.onGitChanged?.(refreshAll)
  addEventListener('focus', refreshAll)
}
function watch(key: string | undefined) {
  if (watched === key) return
  watched = key
  const target = key ? demand.get(key)?.target : undefined
  void ask(target ? { action: 'watch', ...requestFor(target) } : { action: 'unwatch' })
}

function register(target: GitTarget, want: Want) {
  const key = keyOf(target)
  const entry = demand.get(key) ?? { target, users: 0, branches: 0, diff: 0 }
  entry.users++; if (want.branches) entry.branches++; if (want.diff) entry.diff++
  demand.set(key, entry)
  wire()
  if (!views.has(key)) { views.set(key, { loading: true }); emit() }
  watch(key)
  void load(key)
  return () => {
    const left = demand.get(key)
    if (!left) return
    left.users--; if (want.branches) left.branches--; if (want.diff) left.diff--
    if (left.users <= 0) { demand.delete(key); if (watched === key) watch(demand.keys().next().value) }
  }
}

const idle: GitView = { loading: false }
/** Git data for a real Code session. Sessions without a local folder (or prototype sessions) never get Git information. */
export function useGit(c: Conv | undefined, want: Want = {}): GitView & { enabled: boolean } {
  const target = gitSelection(c)
  const key = target ? keyOf(target) : undefined
  const runs = useS(s => s.running)
  const busy = !!(c && runs[c.id])
  useEffect(() => target ? register(target, want) : undefined, [key, !!want.branches, !!want.diff])
  // A finished run may have changed files; refresh when the run state flips.
  useEffect(() => { if (key) void load(key) }, [busy])
  // When a worktree has just been linked (the session leaves «preparing»), the effective directory changed: read it again and watch the new one.
  const preparing = useChatPhase(c?.id) === 'preparing'
  const wasPreparing = useRef(false)
  useEffect(() => {
    if (key && wasPreparing.current && !preparing) { watched = undefined; watch(key); void load(key) }
    wasPreparing.current = preparing
  }, [preparing])
  const view = useSyncExternalStore(subscribe, () => key ? views.get(key) : undefined)
  return { ...(view ?? idle), enabled: !!target }
}

/** GitHub page of the session's repository when a valid GitHub remote is configured (read locally by Main), else undefined. */
export function useGithubUrl(c: Conv | undefined): string | undefined {
  const target = gitSelection(c)
  const key = target ? keyOf(target) : undefined
  const preparing = useChatPhase(c?.id) === 'preparing'
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!target || preparing) { setUrl(undefined); return }
    let current = true
    void ask({ action: 'remote', ...requestFor(target) }).then(reply => {
      const result = reply && 'remote' in reply ? reply.remote : undefined
      if (current) setUrl(result?.ok && result.github ? result.github : undefined)
    })
    return () => { current = false }
  }, [key, preparing])
  return url
}

/** Label for HEAD: the branch, or the short commit when detached. Unknown stays empty. */
export function headLabel(status: GitStatus | undefined): string | undefined {
  if (!status) return
  if (status.head.branch) return status.head.branch
  if (status.head.detached && status.head.commit) return status.head.commit.slice(0, 7)
  return undefined
}
