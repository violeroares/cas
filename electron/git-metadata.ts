import { lstat, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { runGit } from './git-read-policy'
import { resolveGitExecutable } from './git-executable'
import type { ExecutionProtection } from './execution-protection'

/**
 * Permisos, entrega 2.1: Git metadata is integrity data, not working files. Whatever an agent writes there (a hook, `core.hooksPath`, an included
 * configuration file, a worktree pointer) runs later with the user's permissions inside a command that looks harmless, such as `git commit`.
 * These paths are therefore reserved for the file tools and for the operation classifier. A reservation is never turned into an authorization.
 *
 * Reserved:
 *  - anything named `.git` (any folder, nested repositories included), case-insensitively and ignoring trailing dots and spaces, which Windows drops;
 *  - the administrative directory a `.git` file points to (`gitdir`), the common directory (`commondir`) and `config.worktree`;
 *  - the effective hooks directory (`core.hooksPath`, absolute or relative to the work tree, `~/` expanded);
 *  - every file Git reads configuration from (`--show-origin`): repository, worktree, included files, global and system.
 * Where a repository is identified but Git cannot confirm its configuration, the guard reserves everything (see `incomplete`); it never falls back silently.
 * Paths reach this guard already canonical (the file tools reject links and 8.3 aliases through `realpath`), and the comparison is case-insensitive on Windows.
 */
export interface GitMetadataGuard {
  /** True when writing to (or creating, deleting or renaming) `target` would change Git metadata. */
  covers(target: string): boolean
  /** The registered paths beyond the `.git` name rule, for diagnostics and tests. */
  readonly paths: readonly string[]
}

const key = (value: string) => { const resolved = path.resolve(value); return process.platform === 'win32' ? resolved.toLowerCase() : resolved }
/** Windows ignores trailing dots and spaces in a component, so `.git.` and `.git ` are `.git`. */
const gitName = (part: string) => part.replace(/[. ]+$/, '').toLowerCase() === '.git'

/** The `.git` name rule on its own: it needs no repository discovery, so every shield has it. */
export function namesGitMetadata(target: string): boolean {
  return path.resolve(target).split(/[\\/]+/).some(gitName)
}

/** Walks up from `start` to the `.git` entry of the repository that contains it. */
async function findDotGit(start: string): Promise<string | undefined> {
  let current = path.resolve(start)
  for (;;) {
    const candidate = path.join(current, '.git')
    try { await lstat(candidate); return candidate } catch { /* keep walking */ }
    const parent = path.dirname(current)
    if (parent === current) return undefined
    current = parent
  }
}

/** Reads what the `.git` entry itself says. Anything unreadable or unexpected is reported, never ignored. */
async function administrative(dotGit: string): Promise<{ paths: string[]; problem?: string }> {
  const found = [dotGit]
  try {
    const info = await lstat(dotGit)
    let gitDir = dotGit
    if (info.isFile()) {
      const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(dotGit, 'utf8'))
      if (!pointer) return { paths: found, problem: 'El puntero .git no tiene un gitdir legible.' }
      gitDir = path.resolve(path.dirname(dotGit), pointer[1]!)
      found.push(gitDir)
    } else if (!info.isDirectory()) return { paths: found, problem: 'La entrada .git no es un directorio ni un puntero.' }
    found.push(path.join(gitDir, 'config.worktree'))
    try {
      const common = (await readFile(path.join(gitDir, 'commondir'), 'utf8')).trim()
      if (common) found.push(path.resolve(gitDir, common))
    } catch (error) {
      // A plain repository has no commondir; any other failure leaves the shared directory unknown.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return { paths: found, problem: 'No se pudo leer commondir.' }
    }
  } catch { return { paths: found, problem: 'No se pudo leer la entrada .git.' } }
  return { paths: found }
}

/** One retry: a timeout or a transient failure is not proof that Git cannot answer. */
async function gitOnce(executable: string, protection: ExecutionProtection, cwd: string, args: string[]) {
  const first = await runGit(executable, protection, cwd, args, undefined)
  return first && first.code === 0 && !first.truncated ? first : await runGit(executable, protection, cwd, args, undefined)
}

/** Builds the guard for the effective roots of a session (the worktree directories, for a linked session). */
export async function gitMetadataGuard(roots: readonly string[], protection: ExecutionProtection, executable: string | null = resolveGitExecutable() ?? null): Promise<GitMetadataGuard> {
  const registered = new Set<string>()
  const add = (value: string | undefined) => { if (value) registered.add(key(value)) }
  const problems: string[] = []
  // Roots and both Git queries run together: this is on the way to the first tool call of every run.
  const inspected = await Promise.all(roots.map(async root => {
    const dotGit = await findDotGit(root)
    const admin = dotGit ? await administrative(dotGit) : undefined
    const [top, config] = dotGit && executable ? await Promise.all([
      gitOnce(executable, protection, root, ['rev-parse', '--show-toplevel']),
      gitOnce(executable, protection, root, ['config', '--list', '--show-origin', '-z']),
    ]) : [undefined, undefined]
    return { root, dotGit, admin, top, config }
  }))
  for (const { root, dotGit, admin, top, config } of inspected) {
    for (const item of admin?.paths ?? []) add(item)
    if (admin?.problem) problems.push(admin.problem)
    // `rev-parse --show-toplevel` is what `core.hooksPath` is relative to, and it must agree with the `.git` that was found.
    // Outside any repository (no `.git` up the tree) there is nothing to protect and a failing Git is not a problem.
    if (dotGit && !executable) { problems.push('Git no está disponible para confirmar la configuración del repositorio.'); continue }
    if (!dotGit) continue
    const workTree = top?.code === 0 && !top.truncated ? top.stdout.trim() : ''
    if (!workTree) problems.push('Git no confirmó la raíz del árbol de trabajo (error, tiempo agotado o propiedad dudosa).')
    else if (key(workTree) !== key(path.dirname(dotGit))) problems.push('La raíz que informa Git no coincide con el .git encontrado.')
    if (!config || config.code !== 0 || config.truncated) { problems.push('Git no devolvió la configuración completa del repositorio.'); continue }
    // With -z each entry is `origin NUL key NEWLINE value NUL`; both fields come out as separate NUL-terminated strings.
    const fields = config.stdout.split('\0')
    if (fields.length % 2 === 0) problems.push('La configuración de Git llegó incompleta.')
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const origin = fields[i]!
      // Git prints repository origins relative to the directory it ran in (`file:.git/config`).
      if (origin.startsWith('file:')) add(path.resolve(root, origin.slice(5)))
      const [name, ...rest] = fields[i + 1]!.split('\n')
      if (name!.toLowerCase() === 'core.hookspath') {
        const value = rest.join('\n').trim()
        if (value) add(/^~[\\/]/.test(value) ? path.join(homedir(), value.slice(2)) : path.resolve(workTree || root, value))
      }
    }
  }
  const list = [...registered]
  const incomplete = problems.length ? [...new Set(problems)].join(' ') : undefined
  return {
    paths: list,
    ...(incomplete ? { incomplete } : {}),
    covers(target) {
      if (incomplete || namesGitMetadata(target)) return true
      const candidate = key(target)
      return list.some(item => candidate === item || candidate.startsWith(item.endsWith(path.sep) ? item : item + path.sep))
    },
  }
}
