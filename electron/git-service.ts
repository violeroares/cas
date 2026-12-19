import { spawn } from 'node:child_process'
import { access, copyFile, lstat, mkdtemp, open, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { redactText, toolEnvironment, type ExecutionProtection } from './execution-protection'
import type { WorkspaceFolderScope } from './workspaces'
import type { GitBranch, GitChange, GitChangeKind, GitCommit, GitDiffFile, GitFailure, GitHead, GitOperation, GitRepository, GitResult, GitStatus } from '../src/git-contract'
import { resolveGitExecutable } from './git-executable'
import { githubPage } from './github-remote'

/**
 * Read-only Git inspection in Main (E4.3.1). Pi has no Git API, so CAS runs `git` directly with fixed arguments:
 * no shell, bounded environment, no prompts, no optional locks, no external diff/textconv/fsmonitor, no submodule traversal.
 * Every call re-verifies the trusted folder. Results are always limited to the authorized folder (pathspec `.`),
 * bounded in size and redacted. Anything that cannot be confirmed is reported as unknown (`null`) or as an explicit failure.
 */

export type { GitBranch, GitChange, GitChangeKind, GitCommit, GitDiffFile, GitFailure, GitHead, GitOperation, GitRepository, GitResult, GitStatus }

export const GIT_LIMITS = Object.freeze({ timeoutMs: 15_000, maxOutputBytes: 1_048_576, maxChanges: 500, maxCommits: 100, defaultCommits: 30, maxBranches: 300, maxDiffBytes: 262_144, maxPathLength: 1024, maxUntrackedBytes: 1_048_576 })

interface Run { code: number | null; stdout: Buffer; stderr: string; truncated: boolean; failure?: GitFailure }

// Fixed configuration overrides. They neutralize repository-controlled helpers that would run programs during read commands.
const SAFE_CONFIG = ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.pager=cat', '-c', 'color.ui=false', '-c', 'diff.external=', '-c', 'core.quotepath=false',
  '-c', 'diff.renames=true', '-c', 'status.submoduleSummary=false', '-c', 'protocol.allow=never']

export function gitService(protection: ExecutionProtection, options: { executable?: string } = {}) {
  // Always an absolute path, resolved once (never a bare `git` that the OS could find in the working folder). Without it Git is unavailable.
  const executable = options.executable ?? resolveGitExecutable()
  const inside = (file: string, folder: string) => { const relative = path.relative(path.resolve(folder), path.resolve(file)); return !relative.startsWith('..') && !path.isAbsolute(relative) }
  const children = new Set<ReturnType<typeof spawn>>()
  let closed = false

  function run(cwd: string, args: string[], signal: AbortSignal | undefined, maxBytes: number = GIT_LIMITS.maxOutputBytes, extraEnv: Record<string, string> = {}): Promise<Run> {
    return new Promise(resolve => {
      if (closed) { resolve({ code: null, stdout: Buffer.alloc(0), stderr: '', truncated: false, failure: 'aborted' }); return }
      if (signal?.aborted) { resolve({ code: null, stdout: Buffer.alloc(0), stderr: '', truncated: false, failure: 'aborted' }); return }
      // An executable inside the folder being inspected (or none at all) is never started.
      if (!executable || inside(executable, cwd)) { resolve({ code: null, stdout: Buffer.alloc(0), stderr: '', truncated: false, failure: 'git-unavailable' }); return }
      const env = { ...toolEnvironment(process.env, protection), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', GIT_ASKPASS: '', SSH_ASKPASS: '',
        GIT_EXTERNAL_DIFF: '', LC_ALL: 'C', LANG: 'C', GCM_INTERACTIVE: 'never', ...extraEnv }
      let child: ReturnType<typeof spawn>
      try { child = spawn(executable, ['--no-pager', '--no-optional-locks', ...SAFE_CONFIG, ...args], { cwd, env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }) }
      catch { resolve({ code: null, stdout: Buffer.alloc(0), stderr: '', truncated: false, failure: 'git-unavailable' }); return }
      children.add(child)
      const out: Buffer[] = []
      let size = 0, stderr = '', truncated = false, failure: GitFailure | undefined, settled = false
      const finish = (code: number | null) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        children.delete(child)
        resolve({ code, stdout: Buffer.concat(out), stderr, truncated, ...(failure ? { failure } : {}) })
      }
      const stop = (reason: GitFailure) => { failure ??= reason; if (child.exitCode === null) child.kill() }
      const abort = () => stop('aborted')
      const timer = setTimeout(() => stop('timeout'), GIT_LIMITS.timeoutMs)
      signal?.addEventListener('abort', abort, { once: true })
      child.stdout!.on('data', (chunk: Buffer) => {
        if (truncated) return
        const room = maxBytes - size
        if (chunk.length > room) { out.push(chunk.subarray(0, Math.max(0, room))); size = maxBytes; truncated = true; if (child.exitCode === null) child.kill() }
        else { out.push(chunk); size += chunk.length }
      })
      child.stderr!.on('data', (chunk: Buffer) => { if (stderr.length < 8192) stderr += chunk.toString('utf8').slice(0, 8192 - stderr.length) })
      child.once('error', error => { failure ??= (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'git-unavailable' : 'failed'; finish(null) })
      child.once('close', code => finish(code))
    })
  }

  /** Re-verifies trust at every call and returns the folder's real path to use as the working directory. */
  /** Line count of a regular text file without following links; `null` when it cannot be counted reliably. */
  async function countLines(file: string): Promise<number | null> {
    try {
      const info = await lstat(file)
      if (!info.isFile() || info.size > GIT_LIMITS.maxUntrackedBytes) return null
      const handle = await open(file, 'r')
      try {
        const data = await handle.readFile()
        if (data.includes(0)) return null
        let lines = 0
        for (const byte of data) if (byte === 10) lines++
        return data.length && data[data.length - 1] !== 10 ? lines + 1 : lines
      } finally { await handle.close() }
    } catch { return null }
  }
  async function authorized(scope: WorkspaceFolderScope): Promise<string> {
    await scope.verify()
    protection.assertPath(scope.root.path)
    return scope.root.path
  }
  const failure = (result: Run): GitFailure | undefined => {
    if (result.failure) return result.failure
    if (result.code === 0 || result.truncated) return undefined // Truncated runs are stopped on purpose.
    if (/dubious ownership|safe\.directory/i.test(result.stderr)) return 'unsafe-repository'
    if (/not a git repository/i.test(result.stderr)) return 'not-repository'
    return 'failed'
  }
  async function detect(cwd: string, signal?: AbortSignal): Promise<GitResult<{ repository: GitRepository }>> {
    const result = await run(cwd, ['rev-parse', '--is-inside-work-tree', '--is-bare-repository', '--show-prefix'], signal)
    const reason = failure(result)
    if (reason) return { ok: false, reason }
    const [inside, bare, ...rest] = result.stdout.toString('utf8').split(/\r?\n/)
    if (bare === 'true' || inside !== 'true') return { ok: false, reason: 'unsupported-repository' }
    const prefix = rest.join('\n').trim().replace(/\\/g, '/').replace(/\/$/, '')
    return { ok: true, repository: { atRoot: prefix === '', prefix } }
  }
  // Merge, rebase, cherry-pick, revert or bisect left unfinished: marker files inside the repository's own git directory.
  async function unfinishedOperation(cwd: string, signal?: AbortSignal): Promise<GitOperation | null> {
    const dir = await run(cwd, ['rev-parse', '--absolute-git-dir'], signal)
    if (failure(dir)) return null
    const gitDir = path.normalize(dir.stdout.toString('utf8').trim())
    const present = (name: string) => access(path.join(gitDir, name)).then(() => true, () => false)
    for (const [name, operation] of [['MERGE_HEAD', 'merge'], ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['BISECT_LOG', 'bisect']] as const) {
      if (await present(name)) return operation
    }
    return null
  }
  const text = async (value: Buffer) => redactText(value.toString('utf8'), await protection.secrets())
  const cleanPath = (candidate: string) => {
    if (!candidate || candidate.length > GIT_LIMITS.maxPathLength || /[\u0000-\u001f]/.test(candidate)) return
    const normalized = candidate.replace(/\\/g, '/')
    if (path.posix.isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized) || normalized.startsWith('-') || normalized.startsWith(':')) return
    if (normalized.split('/').some(part => part === '..')) return
    return normalized
  }

  const kindOf = (code: string): GitChangeKind | null => ({ M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', T: 'typechange', U: 'unmerged' } as Record<string, GitChangeKind>)[code] ?? null

  return {
    /** Detects whether the authorized folder belongs to a working-tree repository. */
    async detect(scope: WorkspaceFolderScope, signal?: AbortSignal): Promise<GitResult<{ repository: GitRepository }>> {
      try { return await detect(await authorized(scope), signal) } catch { return { ok: false, reason: 'failed' } }
    },

    /** Where the repository metadata lives, for change notification. Nothing is read from it. */
    async locate(scope: WorkspaceFolderScope, signal?: AbortSignal): Promise<GitResult<{ repository: GitRepository; gitDir: string; commonDir?: string }>> {
      try {
        const cwd = await authorized(scope)
        const detected = await detect(cwd, signal)
        if (!detected.ok) return detected
        const result = await run(cwd, ['rev-parse', '--absolute-git-dir'], signal)
        const reason = failure(result)
        if (reason) return { ok: false, reason }
        // The shared Git directory (branches and commits made from any worktree live there). Optional: only a hint to refresh state.
        const common = await run(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'], signal)
        const commonDir = failure(common) ? undefined : path.normalize(common.stdout.toString('utf8').trim())
        return { ok: true, repository: detected.repository, gitDir: path.normalize(result.stdout.toString('utf8').trim()), ...(commonDir ? { commonDir } : {}) }
      } catch { return { ok: false, reason: 'failed' } }
    },

    /** Branch, upstream, and changes limited to the authorized folder. */
    async status(scope: WorkspaceFolderScope, signal?: AbortSignal): Promise<GitResult<{ status: GitStatus }>> {
      try {
        const cwd = await authorized(scope)
        const detected = await detect(cwd, signal)
        if (!detected.ok) return detected
        const result = await run(cwd, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal', '--ignore-submodules=all', '--', '.'], signal)
        const reason = failure(result)
        if (reason) return { ok: false, reason }
        const head: GitHead = { branch: null, detached: false, commit: null, unborn: false }
        let upstream: string | null = null, ahead: number | null = null, behind: number | null = null
        const changes: GitChange[] = []
        let conflicts = 0, truncated = result.truncated
        const fields = result.stdout.toString('utf8').split('\0')
        if (result.truncated) fields.pop() // The last record may be incomplete.
        for (let i = 0; i < fields.length; i++) {
          const entry = fields[i]!
          if (!entry) continue
          if (entry.startsWith('# branch.oid ')) { const oid = entry.slice(13); head.unborn = oid === '(initial)'; head.commit = head.unborn ? null : oid; continue }
          if (entry.startsWith('# branch.head ')) { const name = entry.slice(14); head.detached = name === '(detached)'; head.branch = head.detached ? null : name; continue }
          if (entry.startsWith('# branch.upstream ')) { upstream = entry.slice(18); continue }
          if (entry.startsWith('# branch.ab ')) { const match = /^\+(\d+) -(\d+)$/.exec(entry.slice(12)); if (match) { ahead = Number(match[1]); behind = Number(match[2]) } continue }
          if (entry.startsWith('#')) continue
          const type = entry[0]
          let change: GitChange | undefined
          if (type === '1') {
            const parts = entry.split(' '), xy = parts[1] ?? '..'
            const file = parts.slice(8).join(' ')
            const staged = kindOf(xy[0]!), unstaged = kindOf(xy[1]!)
            change = { path: file, kind: staged ?? unstaged ?? 'modified', staged, unstaged }
          } else if (type === '2') {
            const parts = entry.split(' '), xy = parts[1] ?? '..'
            const file = parts.slice(9).join(' ')
            const from = fields[++i] ?? ''
            const staged = kindOf(xy[0]!), unstaged = kindOf(xy[1]!)
            change = { path: file, from, kind: staged ?? unstaged ?? 'renamed', staged, unstaged }
          } else if (type === 'u') {
            const file = entry.split(' ').slice(10).join(' ')
            conflicts++
            change = { path: file, kind: 'unmerged', staged: 'unmerged', unstaged: 'unmerged' }
          } else if (type === '?') change = { path: entry.slice(2), kind: 'untracked', staged: null, unstaged: 'untracked' }
          if (!change) continue
          if (changes.length >= GIT_LIMITS.maxChanges) { truncated = true; continue }
          changes.push(change)
        }
        const operation = await unfinishedOperation(cwd, signal)
        const redacted = await protection.secrets()
        const prefix = detected.repository.prefix
        const local = (file: string) => redactText(prefix ? path.posix.relative(prefix, file) : file, redacted)
        for (const change of changes) { change.path = local(change.path); if (change.from) change.from = local(change.from) }
        return { ok: true, status: { repository: detected.repository, head, upstream, ahead, behind, changes, conflicts, operation, clean: !changes.length && !truncated, truncated } }
      } catch { return { ok: false, reason: 'failed' } }
    },

    /** Recent commits reachable from HEAD that touch the authorized folder. */
    async log(scope: WorkspaceFolderScope, options: { limit?: number } = {}, signal?: AbortSignal): Promise<GitResult<{ commits: GitCommit[]; truncated: boolean }>> {
      try {
        const cwd = await authorized(scope)
        const detected = await detect(cwd, signal)
        if (!detected.ok) return detected
        const limit = Number.isInteger(options.limit) && options.limit! >= 1 ? Math.min(options.limit!, GIT_LIMITS.maxCommits) : GIT_LIMITS.defaultCommits
        const result = await run(cwd, ['log', `--max-count=${limit}`, '--no-color', '--decorate=no', '--no-show-signature', '--no-notes', '-z', '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s', '--', '.'], signal)
        // A repository without commits has no history; this is not an error.
        if (result.code !== 0 && !result.failure && /does not have any commits|unknown revision|bad default revision/i.test(result.stderr)) return { ok: true, commits: [], truncated: false }
        const reason = failure(result)
        if (reason) return { ok: false, reason }
        const redacted = await protection.secrets()
        const records = result.stdout.toString('utf8').split('\0').filter(Boolean)
        if (result.truncated) records.pop()
        const commits = records.map(record => {
          const [hash = '', shortHash = '', author = '', date = '', ...subject] = record.split('\x1f')
          return { hash, shortHash, author: redactText(author, redacted), date, subject: redactText(subject.join('\x1f'), redacted) }
        }).filter(commit => /^[0-9a-f]{40,64}$/.test(commit.hash))
        return { ok: true, commits, truncated: result.truncated }
      } catch { return { ok: false, reason: 'failed' } }
    },

    /** Local and remote-tracking branches. Reading is repository-wide; no remote is contacted. */
    async branches(scope: WorkspaceFolderScope, signal?: AbortSignal): Promise<GitResult<{ branches: GitBranch[]; truncated: boolean }>> {
      try {
        const cwd = await authorized(scope)
        const detected = await detect(cwd, signal)
        if (!detected.ok) return detected
        const result = await run(cwd, ['for-each-ref', `--count=${GIT_LIMITS.maxBranches + 1}`, '--sort=-committerdate', '--format=%(refname)%1f%(refname:short)%1f%(objectname:short)%1f%(HEAD)%1f%(upstream:short)%1f%(committerdate:iso-strict)', 'refs/heads', 'refs/remotes'], signal)
        const reason = failure(result)
        if (reason) return { ok: false, reason }
        const branches: GitBranch[] = []
        for (const line of result.stdout.toString('utf8').split(/\r?\n/)) {
          const [ref = '', name = '', commit = '', head = '', upstream = '', date = ''] = line.split('\x1f')
          if (!ref || /\/HEAD$/.test(ref)) continue
          branches.push({ name, remote: ref.startsWith('refs/remotes/'), current: head === '*', commit, upstream: upstream || null, date: date || null })
        }
        const truncated = result.truncated || branches.length > GIT_LIMITS.maxBranches
        return { ok: true, branches: branches.slice(0, GIT_LIMITS.maxBranches), truncated }
      } catch { return { ok: false, reason: 'failed' } }
    },

    /** The GitHub page of the repository's remotes, read from local configuration only (no remote is contacted). `github` is null when none is a valid GitHub remote. */
    async remote(scope: WorkspaceFolderScope, signal?: AbortSignal): Promise<GitResult<{ github: string | null }>> {
      try {
        const cwd = await authorized(scope)
        const detected = await detect(cwd, signal)
        if (!detected.ok) return detected
        const result = await run(cwd, ['config', '--get-regexp', '^remote\\..+\\.url$'], signal, 16384)
        // Exit code 1 only means that no remote is configured.
        if (result.code === 1 && !result.failure) return { ok: true, github: null }
        const reason = failure(result)
        if (reason) return { ok: false, reason }
        const remotes = result.stdout.toString('utf8').split(/\r?\n/).flatMap(line => { const m = /^remote\.(.+)\.url (.+)$/.exec(line); return m ? [{ name: m[1]!, url: m[2]! }] : [] })
        return { ok: true, github: githubPage(remotes) }
      } catch { return { ok: false, reason: 'failed' } }
    },

    /** Unstaged or staged differences for the authorized folder, or for one path inside it. Size is capped. */
    async diff(scope: WorkspaceFolderScope, options: { mode?: 'unstaged' | 'staged' | 'head'; path?: string } = {}, signal?: AbortSignal): Promise<GitResult<{ files: GitDiffFile[]; untracked: string[]; untrackedAdded: number; untrackedUncounted: number; patch: string; truncated: boolean }>> {
      try {
        const cwd = await authorized(scope)
        const pathspec = options.path === undefined ? '.' : cleanPath(options.path)
        if (!pathspec) return { ok: false, reason: 'failed' }
        const detected = await detect(cwd, signal)
        if (!detected.ok) return detected
        // `git diff` refreshes the index even with --no-optional-locks. Work on a private copy so the repository is never written.
        const gitDir = await run(cwd, ['rev-parse', '--absolute-git-dir'], signal)
        const gitDirReason = failure(gitDir)
        if (gitDirReason) return { ok: false, reason: gitDirReason }
        const scratch = await mkdtemp(path.join(os.tmpdir(), 'cas-git-index-'))
        try {
          const index = path.join(scratch, 'index')
          const copied = await copyFile(path.join(gitDir.stdout.toString('utf8').trim(), 'index'), index).then(() => true, (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return false; throw error })
          const env: Record<string, string> = copied ? { GIT_INDEX_FILE: index } : {}
        let against: string[] = options.mode === 'staged' ? ['--cached'] : []
        if (options.mode === 'head') against = (await run(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'], signal)).code === 0 ? ['HEAD'] : ['--cached']
        const common = ['diff', ...against, '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--relative']
        const summary = await run(cwd, [...common, '--numstat', '-z', '--', pathspec], signal, GIT_LIMITS.maxOutputBytes, env)
        const summaryReason = failure(summary)
        if (summaryReason) return { ok: false, reason: summaryReason }
        const redacted = await protection.secrets()
        const files: GitDiffFile[] = []
        const fields = summary.stdout.toString('utf8').split('\0')
        if (summary.truncated) fields.pop()
        for (let i = 0; i < fields.length && files.length < GIT_LIMITS.maxChanges; i++) {
          const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(fields[i]!)
          if (!match) continue
          let file = match[3]!
          if (file === '') { i += 2; file = fields[i] ?? '' } // Renames list the old and new path in the following records.
          files.push({ path: redactText(file, redacted), added: match[1] === '-' ? null : Number(match[1]), removed: match[2] === '-' ? null : Number(match[2]), binary: match[1] === '-' })
        }
        const patch = await run(cwd, [...common, '--unified=3', '--', pathspec], signal, GIT_LIMITS.maxDiffBytes, env)
        const patchReason = failure(patch)
        if (patchReason) return { ok: false, reason: patchReason }
        let untracked: string[] = []; let untrackedAdded = 0; let untrackedUncounted = 0
        if (options.mode !== 'staged') {
          const others = await run(cwd, ['ls-files', '--others', '--exclude-standard', '-z', '--', pathspec], signal)
          if (failure(others)) return { ok: false, reason: failure(others)! }
          const names = others.stdout.toString('utf8').split('\0').filter(Boolean)
          if (others.truncated) names.pop()
          untracked = names.slice(0, GIT_LIMITS.maxChanges).map(name => redactText(name, redacted))
          // Lines of new files, as Git would report them against an empty file. Binary, oversized, unreadable or non-regular files are not counted.
          for (const name of names.slice(0, GIT_LIMITS.maxChanges)) {
            const lines = await countLines(path.join(cwd, name))
            if (lines === null) untrackedUncounted++; else untrackedAdded += lines
          }
          untrackedUncounted += Math.max(0, names.length - GIT_LIMITS.maxChanges)
        }
        return { ok: true, files, untracked, untrackedAdded, untrackedUncounted, patch: await text(patch.stdout), truncated: patch.truncated || summary.truncated || files.length >= GIT_LIMITS.maxChanges }
        } finally { await rm(scratch, { recursive: true, force: true }) }
      } catch { return { ok: false, reason: 'failed' } }
    },

    close() { closed = true; for (const child of children) child.kill() },
  }
}
