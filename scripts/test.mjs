import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'
import electron from 'electron'

// Keep only operating-system variables needed by Electron, with no ambient provider keys.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|TEMP|TMP|APPDATA|LOCALAPPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|USERNAME|OS|COMSPEC)$/i.test(key)))
for (const suite of ['environment', 'restricted-files', 'local-processes', 'powershell-policy', 'git-service', 'git-ipc', 'worktree-links', 'worktree-service', 'worktree-lock', 'worktree-lifecycle', 'effective-scopes', 'worktree-session', 'idle-watchdog', 'operation-classifier', 'powershell-analyzer', 'permission-policy', 'runner-plan', 'git-hooks', 'execution-grants', 'context-destination', 'job-electron', 'catalog', 'app-lifecycle', 'chat', 'effect-recovery', 'execution-events', 'chat-store', 'context-panel', 'tool-activity', 'tool-wording', 'todo', 'thinking', 'session-folders', 'chat-titles', 'timeline', 'profile']) {
  const entry = 'dist-electron/' + suite + '-test.mjs'
  await build({ entryPoints: ['tests/' + suite + '.ts'], outfile: entry, bundle: true, platform: 'node', format: 'esm', packages: 'external' })
  const test = spawnSync(['environment', 'restricted-files', 'local-processes', 'powershell-policy', 'git-service', 'git-ipc', 'worktree-links', 'worktree-service', 'worktree-lock', 'worktree-lifecycle', 'effective-scopes', 'worktree-session', 'idle-watchdog', 'operation-classifier', 'powershell-analyzer', 'permission-policy', 'runner-plan', 'git-hooks', 'execution-grants', 'context-destination', 'job-electron', 'chat-store', 'tool-wording', 'todo', 'thinking', 'session-folders', 'chat-titles', 'timeline'].includes(suite) ? process.execPath : electron, [entry], { stdio: 'inherit', env, timeout: suite === 'chat' ? 300000 : 180000 })
  if (test.error) throw test.error
  process.exitCode = test.status ?? 1
  if (process.exitCode) break
}
