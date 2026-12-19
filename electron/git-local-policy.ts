import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import type { ExecutionProtection } from './execution-protection'
import { repositoryAllowsAgentRead, runGit } from './git-read-policy'
import { namesGitMetadata } from './git-metadata'

/**
 * Permisos 2.3: the repository-side checks a local Git command (`add`, `commit`, `switch`, `checkout -b`, `branch <name>`) must pass before "Automático"
 * runs it without asking. The command's own form was already proven by the operation classifier (explicit literal paths, no forced or destructive options);
 * these checks look at the repository and the real paths. Any doubt, failure or timeout is a problem, and a problem means the user is asked as before.
 *
 * Not a sandbox: Git runs with the user's permissions, and the checks are made right before the command starts (a process outside CAS can still change the
 * repository in that instant). A clean working tree is not required to change branch: Git itself refuses a switch that would overwrite local changes,
 * and the forced and discarding options are never accepted.
 */
export interface GitLocalContext {
  protection: ExecutionProtection
  cwd: string
  executable: string
  signal?: AbortSignal
  /** Effective roots of the session: staged paths must lie inside them. */
  roots: readonly string[]
  /** Reserved paths (Git metadata, CAS worktrees, CAS data). */
  reserved(target: string): boolean
}
export interface GitLocalCommand { sub: string; args: readonly string[] }

const MAX_STAGED = 500
const key = (value: string) => { const resolved = path.resolve(value); return process.platform === 'win32' ? resolved.toLowerCase() : resolved }
const inside = (target: string, root: string) => { const relative = path.relative(key(root), key(target)); return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative)) }
const SAFE_SEGMENT = (segment: string) => !!segment && segment !== '.' && segment !== '..' && !/[. ]$/.test(segment) && !/~\d/.test(segment) && !/[:*?"<>|\u0000-\u001f]/.test(segment)

/** True when the effective hooks directory has anything but samples: hooks run Git-triggered programs and are the user's, not something to start unattended. */
async function activeHooks(ctx: GitLocalContext): Promise<boolean | undefined> {
  const dir = await runGit(ctx.executable, ctx.protection, ctx.cwd, ['rev-parse', '--git-path', 'hooks'], ctx.signal)
  if (!dir || dir.code !== 0 || dir.truncated || !dir.stdout.trim()) return undefined
  try {
    const entries = await readdir(path.resolve(ctx.cwd, dir.stdout.trim()))
    return entries.some(name => !/\.sample$/i.test(name))
  } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? false : undefined }
}

async function topLevel(ctx: GitLocalContext): Promise<string | undefined> {
  const top = await runGit(ctx.executable, ctx.protection, ctx.cwd, ['rev-parse', '--show-toplevel'], ctx.signal)
  return top && top.code === 0 && !top.truncated && top.stdout.trim() ? path.normalize(top.stdout.trim()) : undefined
}

const git = (ctx: GitLocalContext, args: string[], maxBytes?: number) => runGit(ctx.executable, ctx.protection, ctx.cwd, args, ctx.signal, maxBytes)

/** `git add <paths>`: every path is an existing regular file with a single link, or a tracked file that was deleted. Directories and anything else ask. */
async function addProblem(paths: readonly string[], ctx: GitLocalContext): Promise<string | undefined> {
  if (!paths.length) return 'git add sin rutas.'
  for (const target of paths) {
    try {
      const info = await lstat(target)
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) return 'git add solo se ejecuta sin preguntar sobre archivos regulares con un único enlace.'
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return 'No se pudo verificar la ruta de git add.'
      const tracked = await git(ctx, ['ls-files', '--error-unmatch', '-z', '--', path.relative(ctx.cwd, target) || '.'])
      if (!tracked || tracked.code !== 0) return 'La ruta de git add no existe ni está versionada.'
    }
  }
  return undefined
}

/** The staged index of a commit: no links, submodules or reserved paths, nothing outside the environment, and a bounded size. */
async function stagedProblem(ctx: GitLocalContext): Promise<string | undefined> {
  const top = await topLevel(ctx)
  if (!top) return 'No se pudo verificar la raíz del repositorio.'
  const staged = await git(ctx, ['diff', '--cached', '--raw', '-z', '--no-renames', '--no-ext-diff', '--ignore-submodules=none'], 4_194_304)
  if (!staged || staged.code !== 0 || staged.truncated) return 'No se pudo leer el índice preparado.'
  // With --raw -z: `:oldmode newmode oldhash newhash status NUL path NUL`, repeated.
  const fields = staged.stdout.split('\0')
  if (fields.at(-1) === '') fields.pop()
  if (fields.length % 2) return 'El índice preparado llegó incompleto.'
  if (fields.length / 2 > MAX_STAGED) return `El commit incluye más de ${MAX_STAGED} archivos.`
  for (let i = 0; i < fields.length; i += 2) {
    const meta = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/.exec(fields[i]!)
    const file = fields[i + 1]!
    if (!meta) return 'Entrada del índice no reconocida.'
    if (meta[1] === '120000' || meta[2] === '120000') return 'El commit incluye un enlace simbólico.'
    if (meta[1] === '160000' || meta[2] === '160000') return 'El commit incluye un submódulo.'
    if (!['A', 'M', 'D', 'T'].includes(meta[3]!) || meta[3] === 'T') return 'El commit cambia el tipo de un archivo.'
    const segments = file.split('/')
    if (path.isAbsolute(file) || file.includes('\\') || !segments.every(SAFE_SEGMENT)) return 'El commit incluye una ruta no canónica.'
    if (segments.some(segment => namesGitMetadata(segment)) || segments.at(-1)!.toLowerCase() === '.gitmodules') return 'El commit incluye metadatos de Git.'
    const absolute = path.join(top, ...segments)
    if (!ctx.roots.some(root => inside(absolute, root))) return 'El commit incluye archivos fuera del entorno de la sesión.'
    if (ctx.reserved(absolute)) return 'El commit incluye rutas reservadas.'
  }
  return undefined
}

const BRANCH = /^[A-Za-z0-9._/-]{1,200}$/
async function branchExists(name: string, ctx: GitLocalContext): Promise<boolean | undefined> {
  const found = await git(ctx, ['show-ref', '--verify', '--quiet', 'refs/heads/' + name])
  return found && found.code !== null && found.code <= 1 && !found.truncated ? found.code === 0 : undefined
}
async function validBranchName(name: string, ctx: GitLocalContext): Promise<boolean> {
  // `cas/…` branches belong to CAS worktrees (E4.4.5): creating or switching to one is the user's call.
  if (!BRANCH.test(name) || name.startsWith('-') || /^cas\//i.test(name)) return false
  const check = await git(ctx, ['check-ref-format', '--branch', name])
  return !!check && check.code === 0
}

async function branchProblem(command: GitLocalCommand, ctx: GitLocalContext): Promise<string | undefined> {
  const { sub, args } = command
  // switch [-c] a [start] · checkout -b a [start] · branch a [start]
  const creates = (sub === 'switch' && args[0] === '-c') || (sub === 'checkout' && args[0] === '-b') || sub === 'branch'
  const names = (sub === 'switch' || sub === 'checkout') && args[0]?.startsWith('-') ? args.slice(1) : [...args]
  const [name, start] = names
  if (!name || names.length > (creates ? 2 : 1)) return 'Argumentos de rama no verificables.'
  if (!await validBranchName(name, ctx)) return 'El nombre de la rama no es válido o está reservado.'
  const exists = await branchExists(name, ctx)
  if (exists === undefined) return 'No se pudo verificar la rama.'
  if (creates) {
    if (exists) return 'La rama ya existe.'
    if (start !== undefined) {
      if (start.startsWith('-') || /^cas\//i.test(start)) return 'Punto de partida no verificable.'
      const commit = await git(ctx, ['rev-parse', '--verify', '--quiet', start + '^{commit}'])
      if (!commit || commit.code !== 0) return 'El punto de partida no es un commit.'
    }
  } else if (!exists) return 'Solo se cambia sin preguntar a una rama local existente.'
  return undefined
}

/** The reason a local Git command still needs the user's authorization, or undefined when it may run unattended in "Automático". */
export async function gitLocalProblem(command: GitLocalCommand, effects: readonly string[], ctx: GitLocalContext): Promise<string | undefined> {
  try {
    if (!await repositoryAllowsAgentRead(ctx.protection, ctx.cwd, ctx.signal, ctx.executable)) return 'El repositorio tiene configuración, submódulos o filtros que podrían ejecutar programas.'
    // `git add` triggers no hook; every other form here can (pre-commit, commit-msg, post-commit, post-checkout, reference-transaction…).
    if (command.sub !== 'add') {
      const hooks = await activeHooks(ctx)
      if (hooks !== false) return hooks ? 'El repositorio tiene hooks activos: se pide autorización.' : 'No se pudo verificar los hooks del repositorio.'
    }
    switch (command.sub) {
      case 'add': return await addProblem(effects, ctx)
      case 'commit': {
        const head = await git(ctx, ['symbolic-ref', '-q', 'HEAD'])
        if (!head || head.code !== 0 || !head.stdout.trim()) return 'HEAD no está sobre una rama.'
        return await stagedProblem(ctx)
      }
      case 'switch': case 'checkout': case 'branch': return await branchProblem(command, ctx)
      default: return 'Operación de Git no clasificada.'
    }
  } catch { return 'No se pudo verificar el repositorio.' }
}
