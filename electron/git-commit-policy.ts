import { access } from 'node:fs/promises'
import path from 'node:path'
import type { ExecutionProtection } from './execution-protection'
import { runGit } from './git-read-policy'

/**
 * E4.3.5: deterministic rules for `git commit` run by the agent. They apply before the user is asked to authorize the command
 * and never replace that authorization. The flow is an explicit `git add`, then one `git commit -m "<message>"`.
 */

export const COMMIT_FORM = 'Usá exactamente `git commit -m "mensaje"` como único comando, después de preparar los archivos con `git add <rutas>` en un comando aparte.'
const MAX_MESSAGE = 4000
const MAX_MESSAGES = 10

/** The arguments git would receive are the ones after `git`. Returns the reason a commit is not accepted, or undefined when its form is accepted. */
export function commitArgumentsProblem(args: readonly string[]): string | undefined {
  if (args[0] !== 'commit') return 'Las opciones globales de Git (-c, -C, --git-dir…) no se admiten en un commit. ' + COMMIT_FORM
  let messages = 0
  for (let i = 1; i < args.length; i++) {
    const arg = args[i]!
    let message: string | undefined
    if (arg === '-m' || arg === '--message') {
      message = args[++i]
      if (message === undefined) return 'Falta el mensaje del commit. ' + COMMIT_FORM
    } else if (arg.startsWith('--message=')) message = arg.slice(10)
    else if (arg === '-a' || arg === '--all' || /^-[a-zA-Z]*a[a-zA-Z]*$/.test(arg)) return 'No se admite git commit -a: preparé los archivos con git add explícito antes. ' + COMMIT_FORM
    else if (arg === '--') return 'No se admiten rutas en el commit: preparé los archivos con git add. ' + COMMIT_FORM
    else if (!arg.startsWith('-')) return 'No se admiten rutas ni otros argumentos en el commit: preparé los archivos con git add. ' + COMMIT_FORM
    else return `No se admite la opción ${arg.slice(0, 40)} en un commit. ` + COMMIT_FORM
    if (!message.trim() || message.length > MAX_MESSAGE || /[\u0000]/.test(message) || ++messages > MAX_MESSAGES) return 'El mensaje del commit está vacío o es demasiado largo. ' + COMMIT_FORM
  }
  if (!messages) return 'El commit necesita un mensaje con -m. ' + COMMIT_FORM
  return undefined
}

const MARKERS: readonly (readonly [string, string])[] = [['MERGE_HEAD', 'un merge'], ['rebase-merge', 'un rebase'], ['rebase-apply', 'un rebase'],
  ['CHERRY_PICK_HEAD', 'un cherry-pick'], ['REVERT_HEAD', 'un revert'], ['BISECT_LOG', 'un bisect']]

/**
 * E4.4.5: what a commit authorization is bound to. Identity of the working tree (its administrative Git directory), HEAD's symbolic reference (or detached)
 * and the full commit hash: two branches can point at the same commit, so the hash alone does not tell them apart. `undefined`: it could not be verified.
 * Limits: this is a check right before the authorized command starts, not a lock. An external process can still move HEAD in the instant between the
 * check and Git reading it, and CAS cannot stop that.
 */
export async function commitHeadSnapshot(protection: ExecutionProtection, cwd: string, signal?: AbortSignal, executable = 'git'): Promise<string | undefined> {
  const git = (args: string[]) => runGit(executable, protection, cwd, args, signal)
  const dir = await git(['rev-parse', '--absolute-git-dir'])
  if (!dir || dir.code !== 0 || dir.truncated || !dir.stdout.trim()) return undefined
  const ref = await git(['symbolic-ref', '-q', 'HEAD'])
  // `symbolic-ref -q` exits 1 with no output when HEAD is detached; any other outcome is not a reading.
  if (!ref || ref.truncated || (ref.code !== 0 && !(ref.code === 1 && !ref.stdout.trim()))) return undefined
  const head = await git(['rev-parse', '--verify', '-q', 'HEAD'])
  if (!head || head.truncated) return undefined
  const hash = head.code === 0 ? head.stdout.trim() : head.code === 1 && !head.stdout.trim() && ref.code === 0 ? '(unborn)' : undefined
  if (!hash) return undefined
  return [path.normalize(dir.stdout.trim()), ref.code === 0 ? ref.stdout.trim() : '(detached)', hash].join('\n')
}

/** Repository conditions that make a commit unsafe or impossible. Git's effective identity is only read, never invented or changed. */
export async function commitStateProblem(protection: ExecutionProtection, cwd: string, signal?: AbortSignal, executable = 'git'): Promise<string | undefined> {
  const git = (args: string[]) => runGit(executable, protection, cwd, args, signal)
  const dir = await git(['rev-parse', '--absolute-git-dir'])
  if (!dir || dir.code !== 0) return 'La carpeta no es un repositorio Git, o no se pudo verificar su estado.'
  const gitDir = path.normalize(dir.stdout.trim())
  for (const [name, label] of MARKERS) {
    if (await access(path.join(gitDir, name)).then(() => true, () => false)) return `Hay ${label} sin terminar. Terminalo o abortalo antes de hacer un commit; no lo resuelvas por tu cuenta.`
  }
  const unmerged = await git(['ls-files', '-u', '-z'])
  if (!unmerged || unmerged.truncated || unmerged.code !== 0) return 'No se pudo verificar el estado del repositorio.'
  if (unmerged.stdout) return 'Hay archivos con conflictos. Resolvelos antes de hacer un commit.'
  const name = await git(['config', '--get', 'user.name']), email = await git(['config', '--get', 'user.email'])
  if (!name || !email || name.code !== 0 || email.code !== 0 || !name.stdout.trim() || !email.stdout.trim()) {
    return 'Git no tiene identidad configurada (user.name y user.email). No la inventes ni la cambies: avisale al usuario para que la configure.'
  }
  const staged = await git(['diff', '--cached', '--quiet', '--no-ext-diff'])
  if (!staged || staged.code === null) return 'No se pudo verificar el estado del repositorio.'
  if (staged.code === 0) return 'No hay cambios preparados para confirmar. Prepará los archivos con git add <rutas> en un comando aparte y volvé a intentar.'
  if (staged.code !== 1) return 'No se pudo verificar el estado del repositorio.'
  return undefined
}
