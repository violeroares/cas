import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { toolEnvironment, type ExecutionProtection } from './execution-protection'

/**
 * Conservative recognition of read-only Git commands for "Aceptar ediciones" (E4.3.3).
 *
 * Two independent checks must both pass before the agent's `git` command runs without asking:
 *  1. `classifyGitArguments`: the exact arguments (already taken from PowerShell's own syntax tree) are on a short allow list for
 *     `status`, `diff`, `log` and local branch queries. Options are matched by their full spelling; anything else asks.
 *  2. `repositoryAllowsAgentRead`: the repository itself cannot make those commands run programs or leave the folder. A repository can
 *     carry its own configuration (`core.fsmonitor`, textconv/external diff drivers, clean filters, pagers, signature programs, a
 *     different work tree) and submodules with their own configuration, so any of those means the user is asked.
 * Git is never executed to classify anything except `git config --list`, `rev-parse` and `ls-files`, which run no repository code.
 */

/**
 * True when the command text mentions the `git` program as a word. Used by "Automático" to ask for anything that mentions git
 * and is not verified read-only. It cannot see git invoked indirectly from a script, alias or another program's own logic.
 */
export const mentionsGit = (command: string): boolean => /(?:^|[^A-Za-z0-9_.-])git(?:\.exe)?(?![A-Za-z0-9_-])/i.test(command)

// A single argument as it reaches git. No spaces, quotes, `$`, backticks, braces, pipes or redirections.
const TOKEN = /^[A-Za-z0-9._/\\:~^@%,=+-]+$/
const BRANCH_PATTERN = /^[A-Za-z0-9._/\\:~^@%,=+*-]+$/
const NUMBER = /^\d{1,6}$/

const DIFF_FLAGS = new Set(['--stat', '--numstat', '--shortstat', '--name-only', '--name-status', '--summary', '--patch', '-p', '--no-patch', '--no-color',
  '--cached', '--staged', '-w', '--ignore-all-space', '-b', '--ignore-space-change', '--ignore-space-at-eol', '--ignore-blank-lines', '--minimal',
  '--patience', '--histogram', '--no-renames', '-M', '--find-renames', '--full-index', '--abbrev', '--relative', '--no-ext-diff', '--no-textconv', '--raw', '--check'])
const LOG_FLAGS = new Set(['--oneline', '--graph', '--decorate', '--no-decorate', '--all', '--branches', '--tags', '--remotes', '--merges', '--no-merges',
  '--first-parent', '--reverse', '--abbrev-commit', '--no-abbrev-commit', '--follow', '--topo-order', '--date-order', '--author-date-order', '--ancestry-path',
  '--simplify-by-decoration', '--left-right', '--cherry-pick', '--regexp-ignore-case', '-i', '--all-match', '--stat', '--numstat', '--shortstat', '--name-only',
  '--name-status', '--summary', '--patch', '-p', '--no-patch', '--no-color', '-w', '--ignore-all-space', '--no-renames', '-M', '--find-renames', '--no-ext-diff',
  '--no-textconv', '--raw', '--full-index'])
const STATUS_FLAGS = new Set(['-s', '--short', '-b', '--branch', '--porcelain', '--porcelain=v1', '--porcelain=v2', '--long', '-z', '--ignored', '--no-ignored',
  '--ahead-behind', '--no-ahead-behind', '--renames', '--no-renames', '--show-stash', '--no-color', '-u', '-uno', '-unormal', '-uall',
  '--untracked-files', '--untracked-files=no', '--untracked-files=normal', '--untracked-files=all'])
const BRANCH_FLAGS = new Set(['-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose', '--show-current', '--no-color'])

const PRETTY = /^--(?:pretty|format)=(?:oneline|short|medium|full|fuller|reference|raw|email|format:[A-Za-z0-9%:_.,/=+-]+|tformat:[A-Za-z0-9%:_.,/=+-]+|[A-Za-z0-9%:_.,/=+-]+)$/
const VALUE_OPTIONS: readonly RegExp[] = [
  /^--max-count=\d{1,6}$/, /^--skip=\d{1,6}$/, /^--(?:author|committer|grep)=[A-Za-z0-9._@%,:+=^-]{1,100}$/, /^--(?:since|until|after|before)=[A-Za-z0-9._:/+-]{1,40}$/,
  /^--date=(?:iso|iso-strict|short|relative|local|default|human|unix|raw|rfc|rfc2822)$/, /^--decorate=(?:short|full|no|auto)$/, /^--abbrev=\d{1,2}$/, /^-[SG][A-Za-z0-9._()%+-]{1,60}$/,
]

function diffOrLogOption(sub: 'diff' | 'log', option: string): boolean {
  if (/^(?:--unified=|-U)\d{1,4}$/.test(option) || /^--diff-filter=[ACDMRTUXBacdmrtuxb]{1,13}$/.test(option)) return true
  if (sub === 'diff') return DIFF_FLAGS.has(option)
  return LOG_FLAGS.has(option) || PRETTY.test(option) || /^-\d{1,6}$/.test(option) || VALUE_OPTIONS.some(re => re.test(option))
}

const unsafePositional = (value: string) => /^[A-Za-z]:[\\/]/.test(value) || /^[\\/]/.test(value) || value.split(/[\\/]/).includes('..') || /^~/.test(value)

/**
 * Pure decision over the argument list that follows `git`. Returns true only for `status`, `diff`, `log` and local branch queries
 * made of verified arguments. `isProtected` reports paths that must never be read automatically.
 */
export function classifyGitArguments(args: readonly string[], isProtected: (value: string) => boolean = () => false): boolean {
  if (!args.length || args.length > 40) return false
  const [sub, ...rest] = args
  if (sub !== 'status' && sub !== 'diff' && sub !== 'log' && sub !== 'branch') return false
  let separated = false
  let listing = false
  const positionals: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const item = rest[i]!
    if (!item || item.length > 200) return false
    if (separated || !item.startsWith('-')) {
      if (!TOKEN.test(item) && !(sub === 'branch' && BRANCH_PATTERN.test(item))) return false
      positionals.push(item); continue
    }
    if (item === '--') { if (sub === 'branch') return false; separated = true; continue }
    if (!TOKEN.test(item)) return false
    if (sub === 'branch') {
      if (item === '--list') { listing = true; continue }
      if (BRANCH_FLAGS.has(item) || /^-[arv]{1,3}$/.test(item)) continue
      return false
    }
    if (sub === 'status') {
      if (STATUS_FLAGS.has(item) || /^-[sbz]{1,3}$/.test(item)) continue
      return false
    }
    // `-n <number>` / `--max-count <number>` for log: the count is the next argument.
    if (sub === 'log' && (item === '-n' || item === '--max-count' || item === '--skip')) {
      if (!NUMBER.test(rest[i + 1] ?? '')) return false
      i++; continue
    }
    if (!diffOrLogOption(sub, item)) return false
  }
  if (sub === 'branch') {
    // `git branch <name>` creates a branch: names are only accepted as a pattern for `--list`.
    if (positionals.length && !listing) return false
    if (listing && !positionals.every(value => BRANCH_PATTERN.test(value) && !unsafePositional(value))) return false
  }
  return positionals.every(value => !unsafePositional(value) && !isProtected(value))
}

// Repository-controlled configuration that can execute programs, run signature tools or move the work tree.
const DANGEROUS_KEYS: readonly RegExp[] = [
  /^core\.(?:fsmonitor|pager|editor|sshcommand|askpass|gitproxy|hookspath|worktree|alternaterefscommand)$/, /^pager\./, /^alias\.(?:status|diff|log|branch)$/,
  /^diff\.external$/, /^diff\..+\.(?:command|textconv)$/, /^filter\..+\.(?:clean|smudge|process)$/, /^gpg\./, /^log\.showsignature$/, /^credential\./,
  /^extensions\.worktreeconfig$/, /^submodule\..+\.update$/, /^core\.sparsecheckout$/,
]

export interface GitRun { code: number | null; stdout: string; truncated: boolean }

export function runGit(executable: string, protection: ExecutionProtection, cwd: string, args: string[], signal: AbortSignal | undefined, maxBytes = 1_048_576, timeoutMs = 6000): Promise<GitRun | undefined> {
  return new Promise(resolve => {
    if (signal?.aborted) { resolve(undefined); return }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(executable, ['--no-pager', '--no-optional-locks', ...(args[0] === 'config' ? [] : ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat']), ...args], {
        cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...toolEnvironment(process.env, protection), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', GIT_ASKPASS: '', GIT_EXTERNAL_DIFF: '', LC_ALL: 'C', GCM_INTERACTIVE: 'never' },
      })
    } catch { resolve(undefined); return }
    const chunks: Buffer[] = []
    let size = 0; let truncated = false; let settled = false
    const finish = (value: GitRun | undefined) => {
      if (settled) return
      settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort)
      if (child.exitCode === null) child.kill()
      resolve(value)
    }
    const abort = () => finish(undefined)
    const timer = setTimeout(abort, timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })
    child.stdout!.on('data', (chunk: Buffer) => { size += chunk.length; if (size > maxBytes) { truncated = true; finish({ code: null, stdout: '', truncated }); return } chunks.push(chunk) })
    child.once('error', abort)
    child.once('close', code => finish({ code, stdout: Buffer.concat(chunks).toString('utf8'), truncated }))
  })
}

/**
 * True only when the repository at `cwd` (or the absence of one) cannot turn a read-only Git command into code execution.
 * System and user configuration are trusted; repository, work-tree and command scopes are checked. Any doubt returns false.
 */
export async function repositoryAllowsAgentRead(protection: ExecutionProtection, cwd: string, signal?: AbortSignal, executable = 'git'): Promise<boolean> {
  try {
    const config = await runGit(executable, protection, cwd, ['config', '--list', '--show-scope', '-z'], signal)
    if (!config || config.truncated || config.code !== 0) return false
    // With -z each entry is two NUL-terminated fields: the scope, then `key\nvalue`. An odd count means truncated or unexpected output.
    const fields = config.stdout.split('\0')
    if (fields.at(-1) === '') fields.pop()
    if (fields.length % 2) return false
    for (let i = 0; i < fields.length; i += 2) {
      const scope = fields[i]!
      if (scope === 'system' || scope === 'global') continue
      const key = fields[i + 1]!.split('\n')[0]!.toLowerCase()
      if (DANGEROUS_KEYS.some(re => re.test(key))) return false
      if (/^(?:include|includeif\..+)\.path$/.test(key) && scope === 'command') return false
    }
    const top = await runGit(executable, protection, cwd, ['rev-parse', '--show-toplevel'], signal)
    if (!top || top.truncated) return false
    // Outside a repository git only reports an error: nothing to execute.
    if (top.code !== 0) return true
    const root = top.stdout.trim()
    if (!root) return false
    for (const dir of new Set([root, cwd])) {
      if (await stat(path.join(dir, '.gitmodules')).then(() => true, (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return false; throw error })) return false
    }
    // A submodule (gitlink) would make status/diff run git inside another repository with its own configuration.
    const files = await runGit(executable, protection, cwd, ['ls-files', '--stage', '-z'], signal, 4_194_304, 8000)
    if (!files || files.truncated || files.code !== 0) return false
    return !files.stdout.split('\0').some(entry => entry.startsWith('160000 '))
  } catch { return false }
}
