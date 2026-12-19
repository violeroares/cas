import { watch, type FSWatcher } from 'node:fs'

const GIT_STATE = /^(HEAD|index|packed-refs|refs|MERGE_HEAD|REBASE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|rebase-merge|rebase-apply)(?:[\\/]|$)/
const IGNORED_DIRECTORY = /(?:^|[\\/])(?:node_modules|\.next|\.cache)(?:[\\/]|$)|(?:^|[\\/])\.cas[\\/]worktrees(?:[\\/]|$)/i

/** True when a path reported by the file watcher can change what Git reports. `relative` is relative to the watched directory. */
export function relevantChange(relative: string, inGitDir: boolean): boolean {
  if (!relative) return true
  if (inGitDir) return GIT_STATE.test(relative) && !/\.lock$/.test(relative)
  if (/^\.git(?:[\\/]|$)/.test(relative)) return relative === '.git' || GIT_STATE.test(relative.slice(5)) && !/\.lock$/.test(relative)
  return !IGNORED_DIRECTORY.test(relative)
}

/**
 * Notifies Main when the working tree or repository metadata of the watched folders changes, whoever made the change
 * (the user, an external tool, or a PowerShell command run by the agent). Events are coalesced; consumers re-query Git.
 */
export function gitWatcher(onChange: () => void, delay = 350) {
  let watchers: FSWatcher[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const fire = () => { clearTimeout(timer); timer = setTimeout(() => { timer = undefined; onChange() }, delay) }
  function stop() {
    clearTimeout(timer); timer = undefined
    for (const watcher of watchers) { try { watcher.close() } catch { /* Already closed. */ } }
    watchers = []
  }
  return {
    /** Replaces the current watch set. `gitDir` is only needed when the metadata lives outside the folder. */
    set(targets: { root: string; gitDir?: string; commonDir?: string }[]) {
      stop()
      for (const target of targets) {
        for (const [directory, inGitDir] of [[target.root, false], ...(target.gitDir ? [[target.gitDir, true] as const] : []), ...(target.commonDir && target.commonDir !== target.gitDir && !target.commonDir.toLowerCase().startsWith(target.root.toLowerCase()) ? [[target.commonDir, true] as const] : [])] as const) {
          try {
            const watcher = watch(directory, { recursive: true, persistent: false }, (_event, name) => { if (relevantChange(name?.toString() ?? '', inGitDir)) fire() })
            watcher.on('error', () => { /* The folder disappeared; the next query reports it. */ })
            watchers.push(watcher)
          } catch { /* Watching is best effort. Queries on focus and after runs still refresh the data. */ }
        }
      }
    },
    stop,
  }
}
