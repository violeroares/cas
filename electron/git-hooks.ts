import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import type { ExecutionProtection } from './execution-protection'
import { runGit } from './git-read-policy'

/**
 * Permisos, paridad: whether the hooks a local Git command would run can run without asking. The mere existence of a hook is not a reason to ask (the user
 * runs it on every commit); what matters is whether it is still the hook that was there before the agent acted, where it lives and what it does.
 *
 * A hook set is trusted when it lives inside the repository (its work tree or its Git directory), it is made of plain files, no hook that a local command
 * triggers reaches the network or a remote, and its content is the one first observed for that repository, which happens when the session is prepared,
 * before any tool runs. Anything added, edited or moved afterwards asks.
 *
 * Not a sandbox and not a proof of safety: a hook may call other project scripts, which are not covered, and the observation lives as long as the application.
 */
export interface HookState {
  top: string
  dir: string
  /** True when there is at least one hook file that is not a sample. */
  active: boolean
  fingerprint: string
  /** Why this hook set can never run unattended, whatever was observed before. */
  problem?: string
}

const MAX_FILES = 200
const MAX_FILE = 1_000_000
/** The hooks that `add`, `commit`, `switch`, `checkout` and `branch` can start. */
const LOCAL_HOOKS = new Set(['pre-commit', 'pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'post-checkout', 'post-rewrite', 'post-index-change', 'reference-transaction'])
/** A hook that reaches a remote or the network would do, unattended, what a direct command still asks for. */
const REMOTE_EFFECT = /\bgit(?:\.exe)?\s+(?:-\S+\s+)*(?:push|pull|fetch|clone|send-pack)\b|\bcurl\b|\bwget\b|invoke-webrequest|invoke-restmethod|https?:\/\/|\bssh\b|\bscp\b|\brsync\b|\b(?:npm|pnpm|yarn)\s+publish\b|\bdocker\s+push\b|\bdeploy\b/i

const key = (value: string) => { const resolved = path.resolve(value); return process.platform === 'win32' ? resolved.toLowerCase() : resolved }
const inside = (target: string, root: string) => { const relative = path.relative(key(root), key(target)); return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative)) }

export async function hookState(executable: string, protection: ExecutionProtection, cwd: string, signal?: AbortSignal): Promise<HookState | undefined> {
  const ask = async (args: string[]) => {
    const result = await runGit(executable, protection, cwd, args, signal)
    return result && result.code === 0 && !result.truncated && result.stdout.trim() ? path.resolve(cwd, result.stdout.trim()) : undefined
  }
  try {
    const [top, common, configured] = await Promise.all([ask(['rev-parse', '--show-toplevel']), ask(['rev-parse', '--git-common-dir']), ask(['rev-parse', '--git-path', 'hooks'])])
    if (!top || !common || !configured) return undefined
    const real = async (target: string) => await realpath(target).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return target; throw error })
    const [realTop, realCommon, dir] = await Promise.all([real(top), real(common), real(configured)])
    const state = { top: realTop, dir }
    if (!inside(dir, realTop) && !inside(dir, realCommon)) {
      const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return [] as string[]; throw error })
      const active = names.some(name => !/\.sample$/i.test(name))
      return { ...state, active, fingerprint: '', ...(active ? { problem: 'Los hooks están fuera del repositorio.' } : {}) }
    }
    // Husky keeps its stubs in `.husky/_` and the user's hooks next to that folder: both are part of what runs.
    const base = path.basename(dir) === '_' && path.basename(path.dirname(dir)).toLowerCase() === '.husky' ? path.dirname(dir) : dir
    const hash = createHash('sha256')
    let files = 0
    let problem: string | undefined
    const walk = async (folder: string): Promise<void> => {
      const names = (await readdir(folder).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return [] as string[]; throw error })).sort()
      for (const name of names) {
        if (problem) return
        if (/\.sample$/i.test(name)) continue
        const target = path.join(folder, name)
        const info = await lstat(target)
        if (info.isDirectory()) { await walk(target); continue }
        if (++files > MAX_FILES) { problem = 'Hay demasiados archivos de hooks para verificarlos.'; return }
        if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || info.size > MAX_FILE) { problem = `El hook ${name} no es un archivo regular verificable.`; return }
        const data = await readFile(target)
        hash.update(path.relative(base, target).split(path.sep).join('/') + '\0' + data.length + '\0').update(data)
        // Comment lines are not commands.
        if (LOCAL_HOOKS.has(name.toLowerCase()) && REMOTE_EFFECT.test(data.toString('utf8').replace(/^\s*#.*$/gm, ''))) problem = `El hook ${name} usa la red o un remoto.`
      }
    }
    await walk(base)
    return { ...state, active: files > 0, fingerprint: hash.digest('hex'), ...(problem ? { problem } : {}) }
  } catch { return undefined }
}

/** What each repository's hooks looked like the first time CAS saw them. Only observing adds to it; nothing the agent or the user presses changes it. */
export function hookBaselines() {
  const directories = new Map<string, string>()
  const repositories = new Map<string, string>()
  return {
    observe(state: HookState | undefined) {
      if (!state) return
      if (!directories.has(key(state.dir))) directories.set(key(state.dir), state.fingerprint)
      if (!repositories.has(key(state.top))) repositories.set(key(state.top), key(state.dir))
    },
    /** The reason these hooks need the user's authorization, or undefined when they may run unattended. */
    problem(state: HookState | undefined): string | undefined {
      if (!state) return 'No se pudo verificar los hooks del repositorio.'
      if (!state.active) return undefined
      if (state.problem) return state.problem
      if (repositories.get(key(state.top)) !== key(state.dir) || directories.get(key(state.dir)) !== state.fingerprint) return 'Los hooks cambiaron o aparecieron después de que se abrió el repositorio: se pide autorización.'
      return undefined
    },
  }
}
export type HookBaselines = ReturnType<typeof hookBaselines>
